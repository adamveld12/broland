/**
 * Collects one plant's triangles: tubes along curves and textured cards, with
 * crown normals, inner darkening and sway. See PlantMesh for the units.
 */
import type { Vec3 } from "../contracts.ts";
import type { PlantMesh } from "./types.ts";

export const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Unit vector at `azimuth` around y, `elevation` above level (radians). */
export const heading = (azimuth: number, elevation: number): Vec3 => [
  Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.sin(azimuth) * Math.cos(elevation),
];

/** A unit vector across `axis`, turned by `roll` around it; level when roll is 0. */
export function across(axis: Vec3, roll = 0): Vec3 {
  const a = unit(axis);
  const level = Math.abs(a[1]) > 0.999 ? [1, 0, 0] as Vec3 : unit(cross(a, [0, 1, 0]));
  return add(scale(level, Math.cos(roll)), cross(a, level), Math.sin(roll));
}

/** Point at `t` (0 to 1) along a polyline with evenly spaced parameter. */
export function along(points: readonly Vec3[], t: number): Vec3 {
  const x = Math.min(Math.max(t, 0), 1) * (points.length - 1);
  const i = Math.min(Math.floor(x), points.length - 2);
  return add(points[i], sub(points[i + 1], points[i]), x - i);
}

/** `count` + 1 points from `from` to `to`, pushed by `bend` midway and by `droop` (quadratic) at the end. */
export function curve(from: Vec3, to: Vec3, count: number, bend: Vec3 = [0, 0, 0], droop: Vec3 = [0, 0, 0]): Vec3[] {
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    return add(add(add(from, sub(to, from), t), bend, 4 * t * (1 - t)), droop, t * t);
  });
}

/** Mulberry32. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Tube {
  tile: number;
  /** Segments around. */
  sides: number;
  color?: Vec3;
  /** At the first and last point. */
  sway?: readonly [number, number];
  /** Metres of one bark repeat. */
  repeat?: number;
  /** Times the bark goes around; else as the radius and `repeat` give. */
  around?: number;
  /** Scales the radius by angle and point, for buttresses, ribs and flat pads. */
  shape?: (angle: number, point: number) => number;
  /** Closes the last ring to a point this far beyond it. */
  cap?: number;
}

export interface Card {
  tile: number;
  /** Middle of the bottom edge of the tile. */
  base: Vec3;
  /** From the bottom edge to the top one. */
  axis: Vec3;
  /** Unit direction of the tile's rows. */
  side: Vec3;
  width: number;
  color?: Vec3;
  /** At the base and tip. */
  sway?: readonly [number, number];
  /** Offset of the tip from the straight card, growing quadratically; needs `segments`. */
  bend?: Vec3;
  segments?: number;
  /** Lifts both edges off the middle line, metres along the face normal: a V section. */
  fold?: number;
}

export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly tiles: number[] = [];
  private readonly sway: number[] = [];
  private readonly indices: number[] = [];

  /** The next vertex's number, to hand to `crown` later. */
  mark(): number {
    return this.tiles.length;
  }

  private vertex(p: Vec3, n: Vec3, u: number, v: number, color: Vec3, tile: number, sway: number): number {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    this.colors.push(color[0], color[1], color[2]);
    this.tiles.push(tile);
    this.sway.push(sway);
    return this.tiles.length - 1;
  }

  /** Joins rows of `width` vertices starting at `first`. */
  private grid(first: number, width: number, rows: number): void {
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < width; c++) {
        const a = first + r * width + c;
        this.indices.push(a, a + 1, a + width + 1, a, a + width + 1, a + width);
      }
    }
  }

  /** A tapering tube along `points`; a radius of 0 at the end closes it. */
  tube(points: readonly Vec3[], radii: number | readonly number[], tube: Tube): void {
    const { tile, sides, color = [1, 1, 1], sway = [0, 0], repeat = 1.5, shape, cap } = tube;
    const radius = (i: number) => (typeof radii === "number" ? radii : radii[i]);
    const ringCount = points.length + (cap === undefined ? 0 : 1);
    const around = tube.around ?? Math.max(1, Math.round((2 * Math.PI * radius(0)) / repeat));
    const first = this.mark();
    let length = 0;
    let side = across(sub(points[1], points[0]));
    for (let i = 0; i < ringCount; i++) {
      const end = i === points.length;
      const last = points[points.length - 1];
      const direction = unit(sub(
        points[Math.min(i + 1, points.length - 1)],
        points[Math.max(Math.min(i, points.length - 1) - 1, 0)],
      ));
      const p = end ? add(last, direction, cap) : points[i];
      if (i > 0) length += Math.hypot(...sub(p, points[Math.min(i, points.length) - 1]));
      // Carried from ring to ring, so that the tube does not twist.
      side = unit(add(side, direction, -dot(side, direction)));
      const up = cross(direction, side);
      const s = sway[0] + (sway[1] - sway[0]) * (i / (ringCount - 1));
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * 2 * Math.PI;
        const out = add(scale(side, Math.cos(angle)), up, Math.sin(angle));
        const r = end ? 0 : radius(i) * (shape?.(angle, i) ?? 1);
        this.vertex(add(p, out, r), end ? direction : out, (k / sides) * around, length / repeat, color, tile, s);
      }
    }
    this.grid(first, sides + 1, ringCount);
  }

  /** A skin over rows of equally many points, for mounds and planks; `crown` may turn the normals. */
  surface(
    rows: readonly (readonly Vec3[])[], uv: (p: Vec3) => readonly [number, number], tile: number,
    color: (row: number) => Vec3, normal: Vec3 = [0, 1, 0],
  ): void {
    const first = this.mark();
    rows.forEach((row, r) => {
      for (const p of row) this.vertex(p, normal, ...uv(p), color(r), tile, 0);
    });
    this.grid(first, rows[0].length, rows.length);
  }

  /** A textured rectangle, or a strip when bent or folded. */
  card(card: Card): void {
    const { tile, base, axis, side, width, color = [1, 1, 1], sway = [0, 0], bend, fold = 0 } = card;
    const segments = card.segments ?? 1;
    const normal = unit(cross(side, axis));
    const columns = fold === 0 ? [-0.5, 0.5] : [-0.5, 0, 0.5];
    const first = this.mark();
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      let middle = add(base, axis, t);
      if (bend) middle = add(middle, bend, t * t);
      const n = bend ? unit(cross(side, add(axis, bend, 2 * t))) : normal;
      for (const x of columns) {
        const p = add(add(middle, side, x * width), n, Math.abs(x) * 2 * fold);
        this.vertex(p, n, x + 0.5, 1 - t, color, tile, sway[0] + (sway[1] - sway[0]) * t);
      }
    }
    this.grid(first, columns.length, segments + 1);
  }

  /** `count` cards sharing their middle line, evenly turned around it. */
  crossed(card: Card, count = 2): void {
    const axis = unit(card.axis);
    const other = cross(axis, card.side);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI;
      this.card({ ...card, side: add(scale(card.side, Math.cos(a)), other, Math.sin(a)) });
    }
  }

  /**
   * Shades the vertices from `from` on as one rounded mass about `center` with
   * half sizes `radius`: normals turn outward by `blend`, and colour falls to
   * `inner` towards the middle and underside.
   */
  crown(from: number, center: Vec3, radius: Vec3, blend = 0.8, inner = 0.4): void {
    for (let i = from; i < this.tiles.length; i++) {
      const at = i * 3;
      const d: Vec3 = [
        (this.positions[at] - center[0]) / radius[0],
        (this.positions[at + 1] - center[1]) / radius[1],
        (this.positions[at + 2] - center[2]) / radius[2],
      ];
      const far = Math.hypot(...d);
      const out = unit([d[0] / radius[0], d[1] / radius[1] + 0.25 / radius[1], d[2] / radius[2]]);
      let face: Vec3 = [this.normals[at], this.normals[at + 1], this.normals[at + 2]];
      if (dot(face, out) < 0) face = scale(face, -1);
      const n = unit(add(scale(face, 1 - blend), out, blend));
      this.normals.splice(at, 3, ...n);
      const shade = lerp(inner, 1, smooth(0.25, 1, far + 0.3 * d[1]));
      for (let c = 0; c < 3; c++) this.colors[at + c] *= shade;
    }
  }

  build(): PlantMesh {
    if (this.tiles.length > 65536) throw new Error(`plant has ${this.tiles.length} vertices`);
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colors: new Float32Array(this.colors),
      tiles: new Uint8Array(this.tiles),
      sway: new Float32Array(this.sway),
      indices: new Uint16Array(this.indices),
    };
  }
}
