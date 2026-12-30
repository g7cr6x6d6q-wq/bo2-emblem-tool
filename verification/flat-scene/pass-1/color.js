// Colour and placement helpers shared by the solver, the preview, and the guide.
//
// The editor stores hue/saturation/brightness in linear light. Its SVG colour
// matrix multiplies in linearRGB and the browser encodes the result back to
// sRGB, so a stored brightness of 0.30 paints about 0.58 on screen.

export const BOARD = 300;
export const SHAPE_BOX = 256;

export function srgbEncode(v) {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function srgbDecode(v) {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function hsvToRgb(h, s, v) {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

export function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, max];
}

// sRGB channels, 0..1, of the colour a stored layer actually paints.
export function layerScreenRgb(layer) {
  const [r, g, b] = hsvToRgb(layer.hue, layer.saturation, layer.brightness);
  return [srgbEncode(r), srgbEncode(g), srgbEncode(b)];
}

export function layerRgb255(layer) {
  return layerScreenRgb(layer).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255));
}

export function layerHex(layer) {
  const hex = (n) => n.toString(16).padStart(2, '0');
  const [r, g, b] = layerRgb255(layer);
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

function snapScale(v) {
  const sign = v < 0 ? -1 : 1;
  const mag = Math.round(Math.abs(v) / 0.025) * 0.025;
  return sign * Math.max(0.025, Math.round(mag * 1000) / 1000);
}

// Vertical flip becomes a horizontal flip plus 180°, which is the flip the
// game actually has. Both-negative scale is just a 180° turn.
export function normalizeFlip(scalex, scaley, rotateDeg) {
  let rad = rotateDeg * Math.PI / 180;
  let sx = scalex;
  let sy = scaley;
  if (sy < 0) {
    sy = -sy;
    sx = -sx;
    rad += Math.PI;
  }
  let deg = Math.round(rad * 180 / Math.PI) % 360;
  if (deg < 0) deg += 360;
  return { scalex: sx, scaley: sy, rotate: deg };
}

export function snapLayer(layer) {
  const flipped = normalizeFlip(layer.scalex, layer.scaley, layer.rotate);
  const round4 = (v) => Math.round(v * 10000) / 10000;
  return {
    name: layer.name,
    tab: layer.tab,
    x: Math.round(layer.x),
    y: Math.round(layer.y),
    rotate: flipped.rotate,
    hue: round4(layer.hue),
    saturation: round4(layer.saturation),
    brightness: round4(layer.brightness),
    alpha: Math.round(layer.alpha * 100) / 100,
    scalex: snapScale(flipped.scalex),
    scaley: snapScale(flipped.scaley),
  };
}
