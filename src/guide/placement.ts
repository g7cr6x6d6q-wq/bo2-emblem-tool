import { findShape, loadShapeImage } from "../shapes/catalog";
import { CANVAS_SIZE, type EmblemLayer } from "../types";

// Use the artwork itself to measure size. Many catalog icons have a lot of
// transparent padding or their visual center is displaced from the pivot.
export async function placement(layer:EmblemLayer) {
  const meta=findShape(layer.shapeName)!;
  const image=await loadShapeImage(meta);
  const canvas=document.createElement('canvas');
  const w=canvas.width=image.naturalWidth, h=canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d')!;
  ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,w,h).data;
  let left=w,top=h,right=0,bottom=0;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) if(rgba[4*(y*w+x)+3]>=128) {
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const percent=(n:number)=>(100*n/CANVAS_SIZE).toFixed(1)+'%';
  const sx=Math.abs(layer.scaleX),sy=layer.scaleMode==='fixed'?sx:Math.abs(layer.scaleY);
  const width=percent((right-left+1)*sx), height=percent((bottom-top+1)*sy);
  return {
    original:canvas.toDataURL(),
    size:width+' wide, '+height+' tall',
    scale:layer.scaleMode==='fixed'?'Fixed '+sx.toFixed(3):'Free X '+sx.toFixed(3)+' / Y '+sy.toFixed(3),
    position:percent(layer.x)+' from left, '+percent(layer.y)+' from top',
    rotation:layer.rotation>180?+(360-layer.rotation).toFixed(1)+'° counterclockwise':layer.rotation===0?'No rotation':+layer.rotation.toFixed(1)+'° clockwise'
  };
}
