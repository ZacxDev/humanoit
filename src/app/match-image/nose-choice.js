// Nose fit by FORCED CHOICE: one request shows the photo's nose crop and K
// candidate renders that differ only in one slider, and asks which candidate
// is closest. Every candidate is a render, so the photo-vs-render appearance
// difference (shadowed photo alae, crisp rendered ones) is common to all of
// them and cancels. The earlier pairwise "is the photo wider?" question was
// biased by exactly that difference: it widened 8 of 8 test noses,
// including the narrow ones. Shared by the Companion route
// (services/match.mjs), which sends the prompt and validates the reply, and
// the editor (nose.js). Pure.

export const CHOICE_PROMPT_VERSION='nose-choice-1'
export const LETTERS=['A','B','C','D','E']
export const CONFIDENCE=['low','medium','high']

// What each attribute compares, in words the model sees.
export const ASPECTS={
  width:'overall nose width across the nostril wings (alae)',
  tipSize:'size of the nose tip (the rounded lobule)',
  length:'nose length from between the eyes down to where the nose meets the upper lip',
  bridge:'width of the nasal bridge between the eyes',
  tipUpturn:'how much the nose tip points upward'
}
export const ATTRIBUTES=Object.keys(ASPECTS)

export function choicePrompt(attribute,count){
  const letters=LETTERS.slice(0,count)
  return `The first image is a photo of a real person's nose. Images ${letters.join(', ')} are 3D renders of one character that differ ONLY in the ${ASPECTS[attribute]}.
All images are grayscale crops at the SAME SCALE: the inner corners of the eyes are the same distance apart in every image, and the nose is centred.
Which candidate's ${ASPECTS[attribute]} is closest to the person's in the photo, relative to the distance between the inner eye corners?
Ignore skin colour, texture, lighting, shadows, makeup, facial hair, sharpness and expression: every candidate shares the render's look, so judge only the shape.
Answer with JSON: "choice" is one of ${letters.map(l=>'"'+l+'"').join(', ')}; "confidence" is "low", "medium" or "high" ("low" when the photo's nose is hidden, blurred or unclear).`
}

export function choiceSchema(count){
  return {type:'object',properties:{choice:{type:'string',enum:LETTERS.slice(0,count)},confidence:{type:'string',enum:CONFIDENCE}},
    required:['choice','confidence']}
}

// Exactly {choice, confidence} from the fixed enums, else null.
export function parseChoice(value,count){
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const keys=Object.keys(value)
  if(keys.length!==2||!LETTERS.slice(0,count).includes(value.choice)||!CONFIDENCE.includes(value.confidence))return null
  return {choice:value.choice,confidence:value.confidence}
}
