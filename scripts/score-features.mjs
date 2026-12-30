import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const size = 300;
const neutral = (r, g, b) => Math.min(r, g, b) > 125 && Math.max(r, g, b) - Math.min(r, g, b) < 42;
const brown = (r, g, b) => r > 85 && r > g * 1.3 && g > b * 1.25;
const dark = (r, g, b) => r < 80 && g < 65 && b < 55;
const sign = [[193, 58], [282, 82], [270, 139], [180, 118]];
function insidePolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const features = [
  { name: 'character', roi: [125, 25, 240, 207], test: (r, g, b, x, y) => neutral(r, g, b) && !insidePolygon(x, y, sign) },
  { name: 'bush', roi: [140, 120, 278, 207], test: (r, g, b) => g > 35 && g < 120 && g > r * 1.4 && g > b * 1.3 },
  { name: 'flag', roi: [8, 135, 165, 235], test: (r, g, b) => r > 130 && r > g * 2 && r > b * 2 },
  { name: 'basketball', roi: [215, 210, 299, 299], test: brown },
  { name: 'drumstick', roi: [40, 222, 114, 299], test: brown },
  { name: 'pistol', roi: [95, 96, 149, 141], test: neutral },
  { name: 'sun rays', roi: [0, 0, 150, 135], test: (r, g, b) => r > 170 && g > 140 && b < 100, excludeEdgeComponent: true },
];
const details = [
  { name: 'flag pole', roi: [8, 178, 49, 237], test: dark },
  { name: 'ball seams', roi: [219, 214, 295, 293], test: dark },
  { name: 'melon seeds', roi: [121, 239, 204, 279], test: (r, g, b) => r < 42 && g < 42 && b < 42 },
];
async function pixels(path) {
  const canvas = createCanvas(size, size), ctx = canvas.getContext('2d');
  ctx.drawImage(await loadImage(path), 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}
function mask(data, feature) {
  const result = new Uint8Array(size * size), [x0, y0, x1, y1] = feature.roi;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * size + x) * 4;
    if (data[i + 3] > 127 && feature.test(data[i], data[i + 1], data[i + 2], x, y)) result[y * size + x] = 1;
  }
  // Exclude the clipped sun, rather than a hard-coded corner that also excluded
  // one ray and counted part of the sun as a ray.
  if(feature.excludeEdgeComponent) {
    const points=[],seen=new Uint8Array(result.length);
    for(let p=0;p<result.length;p++)if(result[p]&&(p%size===0||p<size)){seen[p]=1;points.push(p);}
    for(let i=0;i<points.length;i++) {
      const p=points[i],x=p%size,y=Math.floor(p/size);
      for(const q of [x?p-1:-1,x+1<size?p+1:-1,y?p-size:-1,y+1<size?p+size:-1])
        if(q>=0&&result[q]&&!seen[q]){seen[q]=1;points.push(q);}
    }
    for(const p of points)result[p]=0;
  }
  return result;
}
function boundary(mask) {
  const result = new Uint8Array(mask.length);
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - size] || !mask[i + size])) result[i] = 1;
  }
  return result;
}
function matchedFraction(a, b, radius) {
  let count = 0, matched = 0;
  for (let i = 0; i < a.length; i++) if (a[i]) {
    count++;
    const x = i % size, y = Math.floor(i / size);
    let found = false;
    for (let yy = Math.max(0, y - radius); yy <= Math.min(size - 1, y + radius) && !found; yy++) {
      for (let xx = Math.max(0, x - radius); xx <= Math.min(size - 1, x + radius); xx++) if (b[yy * size + xx]) { found = true; break; }
    }
    if (found) matched++;
  }
  return count ? matched / count : 0;
}
function f1(a, b, radius) {
  const precision = matchedFraction(b, a, radius), recall = matchedFraction(a, b, radius);
  return precision + recall ? 2 * precision * recall / (precision + recall) : 0;
}
function iou(a, b) {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) intersection++; if (a[i] || b[i]) union++; }
  return union ? intersection / union : 0;
}
export async function scoreImage(path) {
  const source = await pixels('verification/user-source.png'), output = await pixels(path);
  const contours = features.map(feature => {
    const a = mask(source, feature), b = mask(output, feature);
    return { name: feature.name, boundaryF1: f1(boundary(a), boundary(b), 2), iou: iou(a, b) };
  });
  const strokes = details.map(feature => ({ name: feature.name,
    f1: f1(mask(source, feature), mask(output, feature), 1) }));
  return { contours, strokes,
    letteringF1: f1(mask(source, { roi: [180, 55, 290, 144], test: (r, g, b, x, y) => dark(r, g, b) && insidePolygon(x, y, sign) }),
      mask(output, { roi: [180, 55, 290, 144], test: (r, g, b, x, y) => dark(r, g, b) && insidePolygon(x, y, sign) }), 1),
    contourF1: contours.reduce((sum, f) => sum + f.boundaryF1, 0) / contours.length,
    detailF1: strokes.reduce((sum, f) => sum + f.f1, 0) / strokes.length };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const path of process.argv.slice(2)) console.log(JSON.stringify({ path, ...await scoreImage(path) }));
}
