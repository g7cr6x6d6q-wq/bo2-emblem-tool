/** Color helpers matching BO2 HSB-style tinting. */

export function hsvToRgb(
  h: number,
  s: number,
  v: number
): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0,
    g = 0,
    b = 0;
  switch (i % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    case 5:
      r = v;
      g = p;
      b = q;
      break;
  }
  return [r, g, b];
}

export function rgbToHsv(
  r: number,
  g: number,
  b: number
): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const v = max;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, v];
}

export function hsvToHex(
  h: number,
  s: number,
  v: number,
  a = 1
): string {
  const [r, g, b] = hsvToRgb(h, s, v);
  const fmt = (n: number) =>
    Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${fmt(r)}${fmt(g)}${fmt(b)}${fmt(a)}`;
}

export function hexToHsv(hex: string): {
  h: number;
  s: number;
  v: number;
  a: number;
} | null {
  const clean = hex.replace("#", "");
  if (clean.length !== 6 && clean.length !== 8) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const a =
    clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
  if ([r, g, b, a].some((x) => Number.isNaN(x))) return null;
  const [h, s, v] = rgbToHsv(r, g, b);
  return { h, s, v, a };
}

export function displayHsb(h: number, s: number, v: number): string {
  return `H:${Math.round(h * 360)}° S:${Math.round(s * 100)}% B:${Math.round(v * 100)}%`;
}
