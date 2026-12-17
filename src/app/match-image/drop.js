const imageName=/\.(png|jpe?g|webp|avif|gif|bmp)$/i

export const isImageFile=file=>!!file&&(/^image\//.test(file.type||'')||imageName.test(file.name||''))

// A photo dropped on the 3D viewport matches the character to it. Reference
// board cells handle their own drops (and stop propagation); its toolbar and
// grid are excluded here too, so the board keeps its existing behaviour.
export function viewportPhotoDrop(file,target,dialogOpen){
  if(dialogOpen||!isImageFile(file)||typeof target?.closest!=='function')return false
  return !!target.closest('.viewport')&&!target.closest('.ref-grid,.ref-controls')
}
