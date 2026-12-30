import { allShapes } from "../shapes/catalog";
import { CANVAS_SIZE, MAX_LAYERS, type EmblemProject } from "../types";

export function readProject(saved:EmblemProject) {
  if (saved.version !== 1 || saved.canvasSize !== CANVAS_SIZE || !Array.isArray(saved.layers) || saved.layers.length > MAX_LAYERS) {
    throw new Error('Choose a BO2 project JSON with up to 32 layers.');
  }
  for (const layer of saved.layers) {
    if (!layer || !allShapes().some((s) => s.name === layer.shapeName) ||
      !['fixed', 'free'].includes(layer.scaleMode) ||
      typeof layer.outline !== 'boolean' ||
      (layer.protected !== undefined && typeof layer.protected !== 'boolean') ||
      (layer.sceneRole !== undefined && !['sky','ground','bush'].includes(layer.sceneRole)) ||
      (layer.componentRole !== undefined && !['figure-fill','figure-outline','sun','sun-ray','flag-pole','ball-seams','melon-seeds','melon-rind'].includes(layer.componentRole)) ||
      ![layer.x, layer.y, layer.rotation, layer.scaleX, layer.scaleY, layer.hue, layer.saturation, layer.brightness, layer.opacity, layer.zIndex].every(Number.isFinite) ||
      layer.scaleX === 0 || layer.scaleY === 0 ||
      [layer.hue, layer.saturation, layer.brightness, layer.opacity].some((v) => v < 0 || v > 1)) {
      throw new Error('This project contains an invalid layer or an unavailable shape.');
    }
  }
  if(saved.sourceImageDataUrl!==undefined && (typeof saved.sourceImageDataUrl!=='string'
    || !saved.sourceImageDataUrl.startsWith('data:image/png;base64,') || saved.sourceImageDataUrl.length>2000000)) {
    throw new Error('The project contains an invalid embedded source image.');
  }
  const next = [...saved.layers].sort((a,b) => a.zIndex - b.zIndex)
    .map((l,i) => {
      // Convert a vertical reflection into a horizontal flip and half turn.
      const flip = l.scaleMode==='free' && l.scaleY<0;
      return { ...l, scaleX:flip?-l.scaleX:l.scaleX, scaleY:Math.abs(l.scaleMode==='fixed'?l.scaleX:l.scaleY),
        rotation:((l.rotation+(flip?180:0))%360+360)%360, id: `${Date.now()}-${i}`, category: allShapes().find((s) => s.name === l.shapeName)!.category, zIndex: i };
    });

  if (saved.sourceImageName !== undefined && typeof saved.sourceImageName !== 'string') throw new Error('Invalid source name.');
  const layerLimit = saved.layerLimit ?? MAX_LAYERS;
  const shapeSet = saved.shapeSet ?? 'all';
  if (!Number.isInteger(layerLimit) || layerLimit<1 || layerLimit>MAX_LAYERS || !['all','basic','tools'].includes(shapeSet))
    throw new Error('Invalid search settings.');
  return { ...saved, layers:next, shapeSet, layerLimit };
}

export function download(name:string, data:string|Blob) {
  const link=document.createElement('a');
  link.href=typeof data==='string'?data:URL.createObjectURL(data);
  link.download=name;
  link.click();
  if(typeof data!=='string') setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
