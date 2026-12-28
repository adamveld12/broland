/**
 * The geometry that the parts of a town share: hashing, points and lines, the
 * rectangles that buildings and plots are, and where they are.
 */
import type { Point } from "../types.ts";

/** Side of the squares that boxes and pieces of line are filed by. */
export const BUCKET = 32;

export function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A number from 0 to 1 for one use `k` of a hash. */
export const unit = (h: number, k: number): number => mix(h, k) / 4294967296;
export const clamp = (v: number): number => Math.max(0, Math.min(1, v));

/** How far along a to b the point nearest to p is, 0 to 1. */
export function project(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  return clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1));
}

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const t = project(px, py, ax, ay, bx, by);
  const x = px - ax - t * (bx - ax), y = py - ay - t * (by - ay);
  return Math.sqrt(x * x + y * y);
}

/** How far along a to b it meets c to d, 0 to 1, or -1. */
export function meet(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const det = rx * sy - ry * sx;
  if (det === 0) return -1;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / det;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

/** Between two directions, radians from 0 to pi. */
export const angleBetween = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Whether a point is inside a closed line, by the crossings east of it. */
export function inPolygon(outline: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let k = 0, last = outline.length - 1; k < outline.length; last = k++) {
    const a = outline[last]!, b = outline[k]!;
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
}

export function crossesItself(outline: readonly Point[]): boolean {
  const n = outline.length;
  for (let i = 0; i < n; i++) {
    const a = outline[i]!, b = outline[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = outline[j]!, d = outline[(j + 1) % n]!;
      if (meet(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]) >= 0) return true;
    }
  }
  return false;
}

/** Douglas and Peucker: keeps what is further than `tolerance` from the chord, and all of a part whose chord `bad` refuses. */
export function thin(points: readonly Point[], tolerance: number, bad: (a: Point, b: Point) => boolean): Point[] {
  const out: Point[] = [points[0]!];
  const part = (first: number, last: number): void => {
    const a = points[first]!, b = points[last]!;
    let worst = 0, at = (first + last) >> 1;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment(points[i]![0], points[i]![1], a[0], a[1], b[0], b[1]);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (last - first > 1 && (worst > tolerance || bad(a, b))) {
      part(first, at);
      part(at, last);
    } else {
      out.push(b);
    }
  };
  part(0, points.length - 1);
  return out;
}

/** A rectangle on the ground: a building's footprint, the green, a plot. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly yaw: number;
  readonly width: number;
  readonly depth: number;
  /** The way its front looks. */
  readonly fx: number;
  readonly fy: number;
  /** Least room to other buildings. */
  readonly gap: number;
}

export const box = (x: number, y: number, yaw: number, width: number, depth: number, gap: number): Box =>
  ({ x, y, yaw, width, depth, gap, fx: Math.cos(yaw), fy: Math.sin(yaw) });

/** Radius of the circle around it. */
export const radiusOf = (b: Box): number => Math.sqrt(b.width * b.width + b.depth * b.depth) / 2;

/** Whether two boxes come nearer than `gap`, by their separating axes. */
export function overlap(a: Box, b: Box, gap: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const { fx, fy } of [a, b]) {
    for (let side = 0; side < 2; side++) {
      const nx = side ? -fy : fx, ny = side ? fx : fy;
      const ra = (Math.abs(a.fx * nx + a.fy * ny) * a.depth + Math.abs(a.fx * ny - a.fy * nx) * a.width) / 2;
      const rb = (Math.abs(b.fx * nx + b.fy * ny) * b.depth + Math.abs(b.fx * ny - b.fy * nx) * b.width) / 2;
      if (Math.abs(dx * nx + dy * ny) > ra + rb + gap) return false;
    }
  }
  return true;
}

/** Whether a piece of line comes nearer than `room` to a box. */
export function reaches(b: Box, ax: number, ay: number, bx: number, by: number, room: number): boolean {
  // In the box's frame: u along the front, v the way it looks.
  const au = (ay - b.y) * b.fx - (ax - b.x) * b.fy, av = (ax - b.x) * b.fx + (ay - b.y) * b.fy;
  const bu = (by - b.y) * b.fx - (bx - b.x) * b.fy, bv = (bx - b.x) * b.fx + (by - b.y) * b.fy;
  const hu = b.width / 2, hv = b.depth / 2;
  const out = (u: number, v: number): number => Math.sqrt(Math.max(0, Math.abs(u) - hu) ** 2 + Math.max(0, Math.abs(v) - hv) ** 2);
  if (out(au, av) < room || out(bu, bv) < room) return true;
  for (let corner = 0; corner < 4; corner++) {
    if (distanceToSegment(corner & 1 ? hu : -hu, corner & 2 ? hv : -hv, au, av, bu, bv) < room) return true;
  }
  // Right through it: across one of its two middle lines, inside it.
  return meet(au, av, bu, bv, -hu, 0, hu, 0) >= 0 || meet(au, av, bu, bv, 0, -hv, 0, hv) >= 0;
}

/** Boxes by where they are. */
export class Boxes {
  private readonly buckets = new Map<number, Box[]>();
  /** The largest radius of any of them. */
  private largest = 0;

  add(b: Box): void {
    this.largest = Math.max(this.largest, radiusOf(b));
    const key = Math.floor(b.x / BUCKET) * 65536 + Math.floor(b.y / BUCKET);
    const bucket = this.buckets.get(key);
    if (bucket) bucket.push(b);
    else this.buckets.set(key, [b]);
  }

  /** Whether `hit` holds for any box that may reach into the rectangle. */
  some(left: number, low: number, right: number, high: number, hit: (b: Box) => boolean): boolean {
    const r = this.largest;
    for (let x = Math.floor((left - r) / BUCKET); x <= Math.floor((right + r) / BUCKET); x++) {
      for (let y = Math.floor((low - r) / BUCKET); y <= Math.floor((high + r) / BUCKET); y++) {
        if (this.buckets.get(x * 65536 + y)?.some(hit)) return true;
      }
    }
    return false;
  }
}

/** A side of something, from a point on. */
export interface Segment {
  readonly x: number;
  readonly y: number;
  /** Unit direction and length. */
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
}

/** Its sides, counterclockwise from the front. */
export function edges(b: Box): Segment[] {
  const { x, y, fx, fy, width: w, depth: d } = b;
  const at = (u: number, v: number, dx: number, dy: number, length: number): Segment =>
    ({ x: x + fx * v - fy * u, y: y + fy * v + fx * u, dx, dy, length });
  return [
    at(-w / 2, d / 2, -fy, fx, w),
    at(w / 2, d / 2, -fx, -fy, d),
    at(w / 2, -d / 2, fy, -fx, w),
    at(-w / 2, -d / 2, fx, fy, d),
  ];
}
