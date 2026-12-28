/**
 * Convex polygons on a town's plane, their corners counterclockwise: cut by a
 * line, shrunk, measured and compared. Each side carries what the caller says
 * of it, so that it is still known after cutting.
 */
import type { Point } from "../types.ts";

export interface Corner<T> {
  readonly x: number;
  readonly y: number;
  /** Of the side from this corner to the next. */
  readonly tag: T;
}

/** The part where `nx x + ny y` is at most `most`; the side that the cut makes gets `tag`. */
export function cut<T>(poly: readonly Corner<T>[], nx: number, ny: number, most: number, tag: T): Corner<T>[] {
  const out: Corner<T>[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const da = a.x * nx + a.y * ny - most, db = b.x * nx + b.y * ny - most;
    if (da <= 0) out.push(a);
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, tag: da <= 0 ? tag : a.tag });
    }
  }
  return out;
}

/** Shrunk by its own distance at each side. */
export function inset<T>(poly: readonly Corner<T>[], by: (tag: T) => number): Corner<T>[] {
  let out = [...poly];
  for (let i = 0; i < poly.length && out.length > 2; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 1e-6) continue;
    // Outwards is to the right of the side.
    const nx = dy / length, ny = -dx / length;
    out = cut(out, nx, ny, nx * a.x + ny * a.y - by(a.tag), a.tag);
  }
  return out;
}

export function areaOf(poly: readonly { readonly x: number; readonly y: number }[]): number {
  let twice = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

export function centroidOf(poly: readonly { readonly x: number; readonly y: number }[]): Point {
  // About the first corner, so that nothing is lost far from the origin.
  const o = poly[0]!;
  let x = 0, y = 0, twice = 0;
  for (let i = 1; i + 1 < poly.length; i++) {
    const ax = poly[i]!.x - o.x, ay = poly[i]!.y - o.y, bx = poly[i + 1]!.x - o.x, by = poly[i + 1]!.y - o.y;
    const c = ax * by - bx * ay;
    twice += c;
    x += (ax + bx) * c;
    y += (ay + by) * c;
  }
  return twice === 0 ? [o.x, o.y] : [o.x + x / (3 * twice), o.y + y / (3 * twice)];
}

/** Whether a point is inside, or less than `tolerance` out. */
export function holds(poly: readonly { readonly x: number; readonly y: number }[], x: number, y: number, tolerance: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (dx * (y - a.y) - dy * (x - a.x) < -tolerance * Math.hypot(dx, dy)) return false;
  }
  return true;
}

/** Whether two are more than `gap` apart across some side of either. */
export function apart(a: readonly Point[], b: readonly Point[], gap: number): boolean {
  const beyond = (p: readonly Point[], q: readonly Point[]): boolean => p.some(([x, y], i) => {
    const [nx, ny] = p[(i + 1) % p.length]!;
    const dx = nx - x, dy = ny - y, least = -gap * Math.hypot(dx, dy);
    return q.every((v) => dx * (v[1] - y) - dy * (v[0] - x) < least);
  });
  return beyond(a, b) || beyond(b, a);
}

/** The convex hull, counterclockwise. */
export function hull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2]!, b = out[out.length - 1]!;
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}
