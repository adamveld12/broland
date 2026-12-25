/**
 * Antialiased shapes for the tile painters. Coordinates and sizes are shares of
 * the tile, y down from the top; colours are sRGB, 0 to 255.
 */
export interface Canvas {
  readonly rgba: Uint8ClampedArray;
  readonly size: number;
}

export type Rgb = readonly [number, number, number];

export const shade = (color: Rgb, factor: number): Rgb => [color[0] * factor, color[1] * factor, color[2] * factor];

export const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Lays `color` over the pixel with coverage `a`. */
function blend({ rgba }: Canvas, at: number, color: Rgb, a: number): void {
  const below = (rgba[at + 3] / 255) * (1 - a);
  const out = a + below;
  if (out <= 0) return;
  for (let c = 0; c < 3; c++) rgba[at + c] = (color[c] * a + rgba[at + c] * below) / out;
  rgba[at + 3] = out * 255;
}

/** A segment with rounded ends, `w0` wide at its start and `w1` at its end. */
export function stroke(
  canvas: Canvas, x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, color: Rgb,
): void {
  const { size } = canvas;
  const ax = x0 * size, ay = y0 * size, bx = x1 * size - ax, by = y1 * size - ay;
  const r0 = (w0 * size) / 2, r1 = (w1 * size) / 2;
  const pad = Math.max(r0, r1) + 1;
  const lengthSquared = bx * bx + by * by || 1;
  const top = Math.max(0, Math.floor(Math.min(ay, ay + by) - pad));
  const bottom = Math.min(size - 1, Math.ceil(Math.max(ay, ay + by) + pad));
  const left = Math.max(0, Math.floor(Math.min(ax, ax + bx) - pad));
  const right = Math.min(size - 1, Math.ceil(Math.max(ax, ax + bx) + pad));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const px = x + 0.5 - ax, py = y + 0.5 - ay;
      const t = Math.min(Math.max((px * bx + py * by) / lengthSquared, 0), 1);
      const a = r0 + (r1 - r0) * t + 0.5 - Math.hypot(px - bx * t, py - by * t);
      if (a > 0) blend(canvas, (y * size + x) * 4, color, Math.min(a, 1));
    }
  }
}

export function disc(canvas: Canvas, x: number, y: number, radius: number, color: Rgb): void {
  stroke(canvas, x, y, x, y, radius * 2, radius * 2, color);
}

/**
 * A pointed leaf from its stalk at (x, y) towards `angle` (radians, 0 right,
 * -π/2 up), with one half darker and a pale midrib.
 */
export function leaf(
  canvas: Canvas, x: number, y: number, angle: number, length: number, width: number, color: Rgb,
): void {
  const { size } = canvas;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const long = length * size, wide = width * size;
  const cx = x * size + (dx * long) / 2, cy = y * size + (dy * long) / 2;
  const reach = Math.max(long, wide) / 2 + 1;
  const dark = shade(color, 0.82), rib = shade(color, 1.18);
  for (let py = Math.max(0, Math.floor(cy - reach)); py <= Math.min(size - 1, cy + reach); py++) {
    for (let px = Math.max(0, Math.floor(cx - reach)); px <= Math.min(size - 1, cx + reach); px++) {
      const rx = px + 0.5 - cx, ry = py + 0.5 - cy;
      const u = ((rx * dx + ry * dy) / long) * 2;
      if (u <= -1 || u >= 1) continue;
      const v = ry * dx - rx * dy;
      const half = (wide / 2) * (1 - u * u) * (1 - 0.25 * u);
      const a = half + 0.5 - Math.abs(v);
      if (a <= 0) continue;
      blend(canvas, (py * size + px) * 4, Math.abs(v) < 0.6 && u < 0.6 ? rib : v < 0 ? color : dark, Math.min(a, 1));
    }
  }
}

/** Value noise in 0 to 1 that repeats every 1 in x and y, with `cellsX` by `cellsY` lattice cells. */
export function noise(x: number, y: number, cellsX: number, cellsY: number, seed = 0): number {
  const gx = x * cellsX, gy = y * cellsY;
  const ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy;
  const at = (i: number, j: number) => {
    let h = Math.imul(((i % cellsX) + cellsX) % cellsX, 374761393)
      + Math.imul(((j % cellsY) + cellsY) % cellsY, 668265263) + Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
  const low = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
  return top + (low - top) * sy;
}

/** Fills the whole tile opaquely, one colour per texel, as for bark. */
export function fill(canvas: Canvas, color: (x: number, y: number) => Rgb): void {
  const { rgba, size } = canvas;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = color(x / size, y / size);
      rgba.set([c[0], c[1], c[2], 255], (y * size + x) * 4);
    }
  }
}
