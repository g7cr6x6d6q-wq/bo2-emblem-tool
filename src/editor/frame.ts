import { CANVAS_SIZE as size } from "../types";

export interface Frame {
  mode: 'fit' | 'fill';
  zoom: number;
  x: number;
  y: number;
}

export const centered: Frame = { mode:'fit', zoom:1, x:0, y:0 };

export async function decodeImage(url:string) {
  const image = new Image();
  image.src=url;
  try { await image.decode(); } catch { throw new Error("Could not read that image. Try a PNG, JPEG or WebP file."); }
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("This image is empty.");
  return image;
}

// Translation is in board units. Prevent panning off the image or accidentally
// creating a transparent gap when cropping an opaque photograph.
export function position(image: HTMLImageElement, frame:Frame) {
  const fit = frame.mode === 'fit' ? Math.min : Math.max;
  const factor = fit(size/image.naturalWidth, size/image.naturalHeight) * frame.zoom;
  const width = image.naturalWidth*factor, height = image.naturalHeight*factor;
  const clamp = (delta:number, length:number) => {
    const limit = Math.max(0,(length-size)/2);
    return Math.min(limit,Math.max(-limit,delta));
  };
  return { width, height, x:clamp(frame.x,width), y:clamp(frame.y,height) };
}

export function frameImage(image: HTMLImageElement, frame: Frame) {
  const board = document.createElement("canvas");
  board.width=board.height=size;
  const {width,height,x,y} = position(image,frame);
  const ctx=board.getContext('2d')!;
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,(size-width)/2+x,(size-height)/2+y,width,height);
  return board;
}
