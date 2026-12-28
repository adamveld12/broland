/**
 * The flat map of a town: the geometry its parts share, the grid the land is
 * sampled on, the cheapest way over it, after Galin and others 2010, and the
 * network of streets as a graph, in which nothing crosses without a node.
 */
import { totalWidth, type RoadProfile } from "../roads/profile.ts";
import type { Point, Road, Street as PlanStreet } from "./types.ts";

/** Side of a grid cell, metres. Cells are counted from the plane's (0, 0). */
export const CELL = 8;
/** Ground nearer to water than this is crossed by a bridge or not at all. */
const WET = 3;
/** Longest crossing of water. */
const CROSSING = 60;
/** Cells this near a road have reached it. */
export const REACHED = 6;
/** Least distance from water, and height above it, which is asked only this near. */
export const DRY = 8;
const ABOVE = 0.7;
const SHORE = 30;
/** Most the ground may fall under a building. */
const FALL = 2.5;
/** Room between a building and the edge of a roadway. */
export const VERGE = 1.5;
/** How far from a road `Grid.road` is known. */
const ROAD_REACH = 96;
/** Side of the squares that boxes and pieces of line are filed by. */
const BUCKET = 32;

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

/** Whether a point is inside a closed line, by the crossings east of it. */
export function inPolygon(outline: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let k = 0, last = outline.length - 1; k < outline.length; last = k++) {
    const a = outline[last]!, b = outline[k]!;
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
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

/** What is known of the land, per cell. */
export class Grid {
  readonly size: number;
  readonly height: Float32Array;
  readonly water: Float32Array;
  /** Cell middle inside the town's outline. */
  readonly inside: Uint8Array;
  /** Taken by a building or the green. */
  readonly blocked: Uint8Array;
  /** Metres to the middle of the nearest road, Infinity if none is near. */
  readonly road: Float32Array;

  constructor(readonly i0: number, readonly j0: number, readonly cols: number, readonly rows: number) {
    this.size = cols * rows;
    this.height = new Float32Array(this.size).fill(NaN);
    this.water = new Float32Array(this.size).fill(Infinity);
    this.inside = new Uint8Array(this.size);
    this.blocked = new Uint8Array(this.size);
    this.road = new Float32Array(this.size).fill(Infinity);
  }

  x(c: number): number {
    return (this.i0 + (c % this.cols) + 0.5) * CELL;
  }

  y(c: number): number {
    return (this.j0 + Math.floor(c / this.cols) + 0.5) * CELL;
  }

  /** The cell a point is in, or -1. */
  at(x: number, y: number): number {
    const i = Math.floor(x / CELL) - this.i0, j = Math.floor(y / CELL) - this.j0;
    return i < 0 || j < 0 || i >= this.cols || j >= this.rows ? -1 : j * this.cols + i;
  }

  within(x: number, y: number): boolean {
    const c = this.at(x, y);
    return c >= 0 && this.inside[c] === 1;
  }

  /** Interpolated between cell middles; where a neighbour was not sampled, the point's own cell stands in. */
  sample(values: Float32Array, x: number, y: number): number {
    const fx = x / CELL - 0.5 - this.i0, fy = y / CELL - 0.5 - this.j0;
    const i = Math.max(0, Math.min(this.cols - 2, Math.floor(fx))), j = Math.max(0, Math.min(this.rows - 2, Math.floor(fy)));
    const u = Math.max(0, Math.min(1, fx - i)), v = Math.max(0, Math.min(1, fy - j));
    const c = j * this.cols + i;
    const a = values[c]!, b = values[c + 1]!, d = values[c + this.cols]!, e = values[c + this.cols + 1]!;
    const sum = (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + e * u) * v;
    // NaN and Infinity (no water near) do not interpolate.
    return Number.isFinite(sum) ? sum : values[this.at(x, y)] ?? NaN;
  }

  wetAt(x: number, y: number): boolean {
    const c = this.at(x, y);
    return c >= 0 && this.water[c]! < WET;
  }

  slope(x: number, y: number): number {
    const h = this.height;
    const gx = this.sample(h, x + 4, y) - this.sample(h, x - 4, y);
    const gy = this.sample(h, x, y + 4) - this.sample(h, x, y - 4);
    return Math.sqrt(gx * gx + gy * gy) / 8;
  }

  /** Far enough from water, and high enough above it. */
  dry(x: number, y: number): boolean {
    const water = this.sample(this.water, x, y);
    if (water < DRY) return false;
    if (water > SHORE) return true;
    const gx = this.sample(this.water, x + CELL, y) - this.sample(this.water, x - CELL, y);
    const gy = this.sample(this.water, x, y + CELL) - this.sample(this.water, x, y - CELL);
    const g = Math.sqrt(gx * gx + gy * gy);
    if (!(g > 0) || g === Infinity) return true;
    // The ground at the water's edge stands in for its level.
    const shore = this.sample(this.height, x - (gx / g) * water, y - (gy / g) * water);
    return !(this.sample(this.height, x, y) - shore < ABOVE);
  }

  /** Whether a building may stand on a box: inside the outline, dry, and not too steep. */
  stands(b: Box, steepest: number): boolean {
    let lowest = Infinity, highest = -Infinity;
    for (let k = 0; k < 5; k++) {
      // The corners and the middle.
      const u = k === 4 ? 0 : (k & 1 ? 0.5 : -0.5) * b.width, v = k === 4 ? 0 : (k & 2 ? 0.5 : -0.5) * b.depth;
      const x = b.x + b.fx * v - b.fy * u, y = b.y + b.fy * v + b.fx * u;
      if (!this.within(x, y) || !this.dry(x, y)) return false;
      const h = this.sample(this.height, x, y);
      lowest = Math.min(lowest, h);
      highest = Math.max(highest, h);
    }
    return !(highest - lowest > FALL || this.slope(b.x, b.y) > steepest);
  }

  /** Keeps paths off a box. */
  block(b: Box): void {
    const r = radiusOf(b) + 4;
    for (let y = b.y - r; y <= b.y + r + CELL; y += CELL) {
      for (let x = b.x - r; x <= b.x + r + CELL; x += CELL) {
        const c = this.at(x, y);
        if (c < 0) continue;
        const dx = this.x(c) - b.x, dy = this.y(c) - b.y;
        if (Math.abs(dy * b.fx - dx * b.fy) < b.width / 2 + 4 && Math.abs(dx * b.fx + dy * b.fy) < b.depth / 2 + 4) this.blocked[c] = 1;
      }
    }
  }

  /** Lowers `road` around a piece of road. */
  near(ax: number, ay: number, bx: number, by: number): void {
    const { cols, rows, i0, j0, road } = this;
    const left = Math.max(0, Math.floor((Math.min(ax, bx) - ROAD_REACH) / CELL) - i0);
    const right = Math.min(cols - 1, Math.floor((Math.max(ax, bx) + ROAD_REACH) / CELL) - i0);
    const low = Math.max(0, Math.floor((Math.min(ay, by) - ROAD_REACH) / CELL) - j0);
    const high = Math.min(rows - 1, Math.floor((Math.max(ay, by) + ROAD_REACH) / CELL) - j0);
    for (let j = low; j <= high; j++) {
      const py = (j0 + j + 0.5) * CELL - ay;
      for (let i = left; i <= right; i++) {
        const d = distanceToSegment((i0 + i + 0.5) * CELL - ax, py, 0, 0, bx - ax, by - ay);
        if (d < road[j * cols + i]!) road[j * cols + i] = d;
      }
    }
  }
}

/** Steps to 16 neighbours, in cells. */
const DIRS: readonly (readonly [number, number])[] = [
  [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
  [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1],
];
const LENGTHS = DIRS.map(([i, j]) => Math.sqrt(i * i + j * j) * CELL);
const ANGLES = DIRS.map(([i, j]) => Math.atan2(j, i));
/** Metres of length that a turn of one radian is worth. */
const TURN = 8;

/** Whether two cells that follow each other on a way are the ends of a crossing. */
function isJump(grid: Grid, a: number, b: number): boolean {
  const i = Math.abs((b % grid.cols) - (a % grid.cols)), j = Math.abs(Math.floor(b / grid.cols) - Math.floor(a / grid.cols));
  return Math.max(i, j) > 2 || (Math.max(i, j) === 2 && i % 2 === 0 && j % 2 === 0);
}

/** A* over the grid. Its arrays are kept from one search to the next. */
export class Router {
  private readonly cost: Float64Array;
  private readonly from: Int32Array;
  private readonly dir: Int8Array;
  private readonly seen: Int32Array;
  private search = 0;
  /** A binary heap of cells by estimated cost. A cell may be in it more than once. */
  private heap: Int32Array;
  private keys: Float64Array;
  private count = 0;

  constructor(private readonly grid: Grid) {
    this.cost = new Float64Array(grid.size);
    this.from = new Int32Array(grid.size);
    this.dir = new Int8Array(grid.size);
    this.seen = new Int32Array(grid.size);
    this.heap = new Int32Array(1024);
    this.keys = new Float64Array(1024);
  }

  private push(cell: number, key: number): void {
    if (this.count === this.heap.length) {
      const heap = new Int32Array(2 * this.count), keys = new Float64Array(2 * this.count);
      heap.set(this.heap);
      keys.set(this.keys);
      this.heap = heap;
      this.keys = keys;
    }
    const { heap, keys } = this;
    let i = this.count++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up]! <= key) break;
      heap[i] = heap[up]!;
      keys[i] = keys[up]!;
      i = up;
    }
    heap[i] = cell;
    keys[i] = key;
  }

  private pop(): number {
    const { heap, keys } = this;
    const top = heap[0]!;
    const n = --this.count;
    const cell = heap[n]!, key = keys[n]!;
    let i = 0;
    for (;;) {
      let next = 2 * i + 1;
      if (next >= n) break;
      if (next + 1 < n && keys[next + 1]! < keys[next]!) next++;
      if (keys[next]! >= key) break;
      heap[i] = heap[next]!;
      keys[i] = keys[next]!;
      i = next;
    }
    heap[i] = cell;
    keys[i] = key;
    return top;
  }

  /**
   * Spreads out from `start` until `done` accepts a cell, which is returned, or
   * until nothing within `most` is left, which gives -1. `slope` is the steepest
   * rise along the way. `towards` is a cell to head for, -1 for none.
   */
  spread(start: number, slope: number, most: number, done: (cell: number) => boolean, towards = -1): number {
    const { grid, cost, from, dir, seen } = this;
    const { cols, rows, height, water, inside, blocked } = grid;
    const search = ++this.search;
    const free = (c: number): boolean => inside[c] === 1 && blocked[c] === 0;
    const rest = (c: number): number => {
      if (towards < 0) return 0;
      const dx = grid.x(c) - grid.x(towards), dy = grid.y(c) - grid.y(towards);
      return Math.sqrt(dx * dx + dy * dy);
    };
    this.count = 0;
    cost[start] = 0;
    from[start] = -1;
    dir[start] = -1;
    seen[start] = search;
    this.push(start, rest(start));
    while (this.count > 0) {
      const key = this.keys[0]!;
      const c = this.pop();
      if (key > cost[c]! + rest(c) + 1e-6) continue;
      if (done(c)) return c;
      const ci = c % cols, cj = (c - ci) / cols, heading = dir[c]!;
      for (let d = 0; d < DIRS.length; d++) {
        const [di, dj] = DIRS[d]!;
        let i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
        let next = j * cols + i;
        let length = LENGTHS[d]!;
        let extra = 0;
        if (water[next]! < WET) {
          // Straight over to the first dry cell, if that is near enough.
          let k = 1;
          do {
            k++;
            i = ci + k * di;
            j = cj + k * dj;
            next = j * cols + i;
          } while (k * LENGTHS[d]! <= CROSSING && i >= 0 && j >= 0 && i < cols && j < rows && water[next]! < WET);
          length = k * LENGTHS[d]!;
          if (length > CROSSING || i < 0 || j < 0 || i >= cols || j >= rows) continue;
          extra = 7 * length + 40;
        } else if (Math.abs(di) + Math.abs(dj) === 3) {
          // A knight's step passes between two cells.
          const a = c + (Math.abs(di) === 2 ? di / 2 : 0) + (Math.abs(dj) === 2 ? dj / 2 : 0) * cols;
          const b = next - (Math.abs(di) === 2 ? di / 2 : 0) - (Math.abs(dj) === 2 ? dj / 2 : 0) * cols;
          if (!free(a) || !free(b) || water[a]! < WET || water[b]! < WET) continue;
        }
        if (!free(next)) continue;
        const rise = Math.abs(height[next]! - height[c]!) / length;
        if (!(rise <= slope)) continue;
        let turn = heading < 0 ? 0 : Math.abs(ANGLES[d]! - ANGLES[heading]!);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        const total = cost[c]! + length * (1 + 4 * (rise / slope) ** 2) + extra + TURN * turn;
        if (total > most || (seen[next] === search && total >= cost[next]!)) continue;
        seen[next] = search;
        cost[next] = total;
        from[next] = c;
        dir[next] = d;
        this.push(next, total + rest(next));
      }
    }
    return -1;
  }

  /** Cost of the last search to a cell, or Infinity. */
  costOf(cell: number): number {
    return this.seen[cell] === this.search ? this.cost[cell]! : Infinity;
  }

  /** The cells from the start of the last search to `end`. */
  way(end: number): number[] {
    const out: number[] = [];
    for (let c = end; c >= 0; c = this.from[c]!) out.push(c);
    return out.reverse();
  }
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

/**
 * Catmull-Rom through the joints, as `through` in src/editor/spline.ts does on
 * the sphere. Gives Bezier points as x, y pairs: joint, handle, handle, joint...
 */
function spline(joints: readonly Point[]): number[] {
  const n = joints.length;
  const at = (i: number): Point => joints[Math.max(0, Math.min(n - 1, i))]!;
  const out: number[] = [];
  const handle = (i: number, towards: number): void => {
    const p = at(i), q = at(towards);
    const end = i === 0 || i === n - 1;
    const a = end ? p : at(i - Math.sign(towards - i)), b = end ? q : at(i + Math.sign(towards - i));
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const k = Math.sqrt(((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2) / (tx * tx + ty * ty || 1)) / 3;
    out.push(p[0] + tx * k, p[1] + ty * k);
  };
  for (let i = 0; i < n - 1; i++) {
    out.push(...at(i));
    handle(i, i + 1);
    handle(i + 1, i);
  }
  out.push(...at(n - 1));
  return out;
}

/**
 * De Casteljau split at `u`, in pieces from the start. The shape is unchanged.
 * At a joint it parts the pieces there, as one without length has no direction.
 */
function cut(curve: readonly number[], u: number): [number[], number[]] {
  const joint = Math.round(u);
  if (Math.abs(u - joint) < 0.01 && joint > 0 && 6 * joint < curve.length - 2) {
    return [curve.slice(0, 6 * joint + 2), curve.slice(6 * joint)];
  }
  const piece = Math.min((curve.length - 2) / 6 - 1, Math.floor(u));
  const t = u - piece, k = 6 * piece;
  const mix = (a: Point, b: Point): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p = (i: number): Point => [curve[k + 2 * i]!, curve[k + 2 * i + 1]!];
  const a = p(0), b = p(1), c = p(2), d = p(3);
  const ab = mix(a, b), bc = mix(b, c), cd = mix(c, d);
  const abc = mix(ab, bc), bcd = mix(bc, cd), m = mix(abc, bcd);
  return [
    [...curve.slice(0, k + 2), ...ab, ...abc, ...m],
    [...m, ...bcd, ...cd, ...curve.slice(k + 6)],
  ];
}

export interface Node {
  readonly x: number;
  readonly y: number;
}

export interface Street {
  readonly from: Node;
  readonly to: Node;
  /** Bezier points as x, y pairs. */
  readonly curve: readonly number[];
  readonly profile: RoadProfile;
}

/** A street, or a road that was there, as a line of short straight pieces. */
export class Line {
  /** Metres along the line to each point. */
  readonly s: number[] = [0];
  gone = false;
  /** Nodes made on a road that was there. */
  readonly nodes: Node[] = [];

  constructor(
    /** x, y pairs. */
    readonly points: readonly number[],
    /** Pieces from the start of the curve to each point. */
    private readonly u: readonly number[],
    readonly half: number,
    readonly street: Street | null,
  ) {
    for (let i = 1; i < points.length / 2; i++) {
      const dx = points[2 * i]! - points[2 * i - 2]!, dy = points[2 * i + 1]! - points[2 * i - 1]!;
      this.s.push(this.s[i - 1]! + Math.sqrt(dx * dx + dy * dy));
    }
  }

  static of(street: Street): Line {
    const c = street.curve;
    const points = [c[0]!, c[1]!], u = [0];
    for (let piece = 0; 6 * piece + 2 < c.length; piece++) {
      const k = 6 * piece;
      const dx = c[k + 6]! - c[k]!, dy = c[k + 7]! - c[k + 1]!;
      const steps = Math.max(2, Math.ceil(Math.sqrt(dx * dx + dy * dy) / 4));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, m = 1 - t;
        const a = m * m * m, b = 3 * m * m * t, d = 3 * m * t * t, e = t * t * t;
        points.push(a * c[k]! + b * c[k + 2]! + d * c[k + 4]! + e * c[k + 6]!, a * c[k + 1]! + b * c[k + 3]! + d * c[k + 5]! + e * c[k + 7]!);
        u.push(piece + t);
      }
    }
    return new Line(points, u, totalWidth(street.profile) / 2, street);
  }

  get length(): number {
    return this.s[this.s.length - 1]!;
  }

  private index(s: number): number {
    let low = 0, high = this.s.length - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.s[mid]! <= s) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** The point `s` metres along, the unit direction there, and the curve's parameter. */
  at(s: number): { x: number; y: number; tx: number; ty: number; u: number } {
    const i = this.index(s), p = this.points;
    const ax = p[2 * i]!, ay = p[2 * i + 1]!, dx = p[2 * i + 2]! - ax, dy = p[2 * i + 3]! - ay;
    const l = this.s[i + 1]! - this.s[i]! || 1;
    const t = clamp((s - this.s[i]!) / l);
    return { x: ax + dx * t, y: ay + dy * t, tx: dx / l, ty: dy / l, u: this.u[i]! + (this.u[i + 1]! - this.u[i]!) * t };
  }

  /** Whether its piece `i` comes nearer than `room` to a box, edge of the roadway counted. */
  reaches(b: Box, i: number, room: number): boolean {
    const p = this.points;
    return reaches(b, p[2 * i]!, p[2 * i + 1]!, p[2 * i + 2]!, p[2 * i + 3]!, this.half + room);
  }
}

/** One straight piece of a line. */
interface Segment {
  readonly line: Line;
  readonly i: number;
  stamp: number;
}

/** Least distance between two nodes, least length of a street, and least angle between two arms. */
const NODE_GAP = 15;
const SHORTEST = 12;
const ARMS = (30 * Math.PI) / 180;

/** A way to a street or road that was found good but not yet made. */
export interface Proposal {
  readonly line: Line;
  readonly profile: RoadProfile;
  /** Where it starts, if at a node that is there. */
  readonly start: Node | null;
  readonly end: Node | { readonly line: Line; readonly s: number };
}

export class Network {
  readonly nodes: Node[] = [];
  readonly lines: Line[] = [];
  private readonly buckets = new Map<number, Segment[]>();
  private stamp = 0;

  constructor(private readonly grid: Grid, roads: readonly Road[]) {
    for (const road of roads) {
      const points: number[] = [];
      for (let i = 0; i < road.points.length; i++) {
        const [x, y] = road.points[i]!;
        const last = road.points[i - 1];
        if (last) {
          const steps = Math.ceil(Math.sqrt((x - last[0]) ** 2 + (y - last[1]) ** 2) / 16);
          for (let k = 1; k < steps; k++) points.push(last[0] + ((x - last[0]) * k) / steps, last[1] + ((y - last[1]) * k) / steps);
        }
        points.push(x, y);
      }
      if (points.length >= 4) this.index(new Line(points, points.filter((_, i) => i % 2 === 0), road.width / 2, null));
    }
  }

  /** The new streets and the nodes at their ends, as a plan has them. */
  plan(): { nodes: Point[]; streets: PlanStreet[] } {
    const nodes: Point[] = [];
    const numbers = new Map<Node, number>();
    const number = (node: Node): number => {
      let n = numbers.get(node);
      if (n === undefined) {
        n = nodes.push([node.x, node.y]) - 1;
        numbers.set(node, n);
      }
      return n;
    };
    const streets: PlanStreet[] = [];
    for (const { street, gone } of this.lines) {
      if (!street || gone) continue;
      const { curve } = street;
      const controls: Point[] = [];
      for (let k = 2; k < curve.length - 2; k += 2) controls.push([curve[k]!, curve[k + 1]!]);
      streets.push({ from: number(street.from), to: number(street.to), controls, profile: street.profile });
    }
    return { nodes, streets };
  }

  private index(line: Line): void {
    this.lines.push(line);
    const p = line.points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i]!, ay = p[i + 1]!, bx = p[i + 2]!, by = p[i + 3]!;
      this.grid.near(ax, ay, bx, by);
      const segment: Segment = { line, i: i / 2, stamp: 0 };
      for (let x = Math.floor(Math.min(ax, bx) / BUCKET); x <= Math.floor(Math.max(ax, bx) / BUCKET); x++) {
        for (let y = Math.floor(Math.min(ay, by) / BUCKET); y <= Math.floor(Math.max(ay, by) / BUCKET); y++) {
          const key = x * 65536 + y;
          const bucket = this.buckets.get(key);
          if (bucket) bucket.push(segment);
          else this.buckets.set(key, [segment]);
        }
      }
    }
  }

  /** Calls `visit` once for every piece that may touch the box, until it returns true. */
  some(left: number, low: number, right: number, high: number, visit: (line: Line, i: number) => boolean): boolean {
    const stamp = ++this.stamp;
    for (let x = Math.floor(left / BUCKET); x <= Math.floor(right / BUCKET); x++) {
      for (let y = Math.floor(low / BUCKET); y <= Math.floor(high / BUCKET); y++) {
        for (const segment of this.buckets.get(x * 65536 + y) ?? []) {
          if (segment.stamp === stamp || segment.line.gone) continue;
          segment.stamp = stamp;
          if (visit(segment.line, segment.i)) return true;
        }
      }
    }
    return false;
  }

  /** Whether a street or road comes nearer than `room` to a box. */
  touches(b: Box, room: number): boolean {
    const r = radiusOf(b) + room + 12;
    return this.some(b.x - r, b.y - r, b.x + r, b.y + r, (line, i) => line.reaches(b, i, room));
  }

  /** Whether a point is nearer than `room` to the roadway of a street or road. */
  nearby(x: number, y: number, room: number): boolean {
    const r = room + 12;
    return this.some(x - r, y - r, x + r, y + r, (line, i) => {
      const p = line.points;
      return distanceToSegment(x, y, p[2 * i]!, p[2 * i + 1]!, p[2 * i + 2]!, p[2 * i + 3]!) < line.half + room;
    });
  }

  /** The nearest point of any line within `reach`: the line, how far along it, and the distance. */
  nearest(x: number, y: number, reach: number): { line: Line; s: number; d: number } | null {
    let best: { line: Line; s: number; d: number } | null = null;
    this.some(x - reach, y - reach, x + reach, y + reach, (line, i) => {
      const p = line.points;
      const ax = p[2 * i]!, ay = p[2 * i + 1]!, dx = p[2 * i + 2]! - ax, dy = p[2 * i + 3]! - ay;
      const t = project(x, y, ax, ay, ax + dx, ay + dy);
      const d = Math.sqrt((x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2);
      if (d <= reach && (!best || d < best.d)) best = { line, s: line.s[i]! + (line.s[i + 1]! - line.s[i]!) * t, d };
      return false;
    });
    return best;
  }

  /** The first place a to b meets a line, skipping places that `skip` passes over. */
  private crossing(ax: number, ay: number, bx: number, by: number, skip: (x: number, y: number) => boolean): { line: Line; s: number; t: number } | null {
    let best: { line: Line; s: number; t: number } | null = null;
    this.some(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (line, i) => {
      const p = line.points;
      const cx = p[2 * i]!, cy = p[2 * i + 1]!, dx = p[2 * i + 2]!, dy = p[2 * i + 3]!;
      const t = meet(ax, ay, bx, by, cx, cy, dx, dy);
      if (t < 0 || (best && t >= best.t)) return false;
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      if (!skip(x, y)) best = { line, s: line.s[i]! + Math.sqrt((x - cx) ** 2 + (y - cy) ** 2), t };
      return false;
    });
    return best;
  }

  /** The directions in which streets and roads leave a node. */
  private arms(node: Node): number[] {
    const out: number[] = [];
    for (const line of this.lines) {
      if (line.gone) continue;
      const street = line.street;
      if (!street) {
        if (!line.nodes.includes(node)) continue;
        const near = this.along(line, node);
        const { tx, ty } = line.at(near);
        out.push(Math.atan2(ty, tx), Math.atan2(-ty, -tx));
        continue;
      }
      const c = street.curve, n = c.length;
      if (street.from === node) out.push(Math.atan2(c[3]! - node.y, c[2]! - node.x));
      if (street.to === node) out.push(Math.atan2(c[n - 3]! - node.y, c[n - 4]! - node.x));
    }
    return out;
  }

  /** How far along a line a node on it is. */
  along(line: Line, node: Node): number {
    if (line.street) return line.street.from === node ? 0 : line.length;
    let best = 0, distance = Infinity;
    for (let i = 0; i < line.s.length; i++) {
      const d = (line.points[2 * i]! - node.x) ** 2 + (line.points[2 * i + 1]! - node.y) ** 2;
      if (d < distance) {
        distance = d;
        best = line.s[i]!;
      }
    }
    // Between two points of the line.
    for (const s of [best - 8, best + 8]) {
      const a = line.at(best), b = line.at(s);
      const t = ((node.x - a.x) * (b.x - a.x) + (node.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1);
      if (t > 0 && t <= 1) return best + (s - best) * t;
    }
    return best;
  }

  private clearOfArms(angle: number, arms: readonly number[]): boolean {
    return arms.every((arm) => Math.abs(Math.atan2(Math.sin(angle - arm), Math.cos(angle - arm))) >= ARMS);
  }

  /** The points of a way thinned part by part, so that both ends of each crossing of water stay. */
  private thinned(raw: readonly Point[], jumps: ReadonlySet<Point>): Point[] {
    const grid = this.grid;
    const wet = (a: Point, b: Point): boolean => {
      const length = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
      for (let d = 4; d < length; d += 4) {
        const x = a[0] + ((b[0] - a[0]) * d) / length, y = a[1] + ((b[1] - a[1]) * d) / length;
        const c = grid.at(x, y);
        if (grid.wetAt(x, y) || (c >= 0 && grid.blocked[c] === 1)) return true;
      }
      return false;
    };
    const joints: Point[] = [raw[0]!];
    let from = 0;
    for (let i = 1; i < raw.length; i++) {
      const crossing = jumps.has(raw[i - 1]!);
      if (!crossing && !jumps.has(raw[i]!) && i < raw.length - 1) continue;
      if (crossing) joints.push(raw[i]!);
      else joints.push(...thin(raw.slice(from, i + 1), 3, wet).slice(1));
      from = i;
    }
    return joints;
  }

  /** The cell middles of a way, and those from which it crosses water. */
  private points(way: readonly number[]): { points: Point[]; jumps: Set<Point> } {
    const grid = this.grid;
    const points: Point[] = way.map((c) => [grid.x(c), grid.y(c)]);
    const jumps = new Set<Point>();
    for (let i = 1; i < way.length; i++) if (isJump(grid, way[i - 1]!, way[i]!)) jumps.add(points[i - 1]!);
    return { points, jumps };
  }

  /** A street with two free ends, `from` and `to`, along a way: the first one of a town. */
  track(way: readonly number[], from: Point, to: Point, profile: RoadProfile): void {
    const { points, jumps } = this.points(way);
    const curve = spline(this.thinned([from, ...points, to], jumps));
    this.add(curve, this.node(from[0], from[1]), this.node(to[0], to[1]), profile);
  }

  /**
   * Makes a street of the cells of a way, ending where it first meets a street
   * or road. `goal` is the point on one that the way heads for. `start` is a
   * node the way leaves from; without one it begins with a free end. `free`
   * tells whether a piece of street of this half width hits no building.
   */
  propose(
    way: readonly number[],
    goal: Point,
    start: Node | null,
    profile: RoadProfile,
    free: (ax: number, ay: number, bx: number, by: number, half: number) => boolean,
  ): Proposal | null {
    const { points, jumps } = this.points(way);
    if (start) {
      const from: Point = [start.x, start.y];
      if (jumps.delete(points[0]!)) jumps.add(from);
      points[0] = from;
    }
    // A little past the goal, so that the line there is surely met.
    const last = points[points.length - 1]!;
    const dx = goal[0] - last[0], dy = goal[1] - last[1], l = Math.sqrt(dx * dx + dy * dy);
    if (l > 0.1) points.push([goal[0] + (dx / l) * 1.5, goal[1] + (dy / l) * 1.5]);

    const nearStart = (x: number, y: number): boolean => start !== null && (x - start.x) ** 2 + (y - start.y) ** 2 < 16;
    let hit: { line: Line; s: number; t: number } | null = null;
    let end = 1;
    for (; end < points.length; end++) {
      const a = points[end - 1]!, b = points[end]!;
      hit = this.crossing(a[0], a[1], b[0], b[1], nearStart);
      if (hit) break;
    }
    if (!hit) {
      // Heading for the end of a line, the way can pass it without crossing.
      const at = this.nearest(goal[0], goal[1], 0.5);
      if (!at) return null;
      hit = { line: at.line, s: at.s, t: 1 };
      end = points.length - 1;
    }
    const m = hit.line.at(hit.s);
    const joints = this.thinned([...points.slice(0, end), [m.x, m.y]], jumps);

    // Where it meets: there, or a little along the line if the angle is too sharp.
    for (const offset of [0, 10, -10, 20, -20, 30, -30]) {
      const s = hit.s + offset;
      if (s < 0 || s > hit.line.length) continue;
      let target: Proposal["end"] = { line: hit.line, s };
      let p: { x: number; y: number } = hit.line.at(s);
      const node = this.nodes.find((n) => (n.x - p.x) ** 2 + (n.y - p.y) ** 2 < NODE_GAP * NODE_GAP);
      if (node) {
        const street = hit.line.street;
        if (node === start || !(street ? street.from === node || street.to === node : hit.line.nodes.includes(node))) continue;
        target = node;
        p = node;
      }
      const kept = joints.slice(0, -1);
      while (kept.length > 1 && (kept[kept.length - 1]![0] - p.x) ** 2 + (kept[kept.length - 1]![1] - p.y) ** 2 < 100) kept.pop();
      kept.push([p.x, p.y]);
      const curve = spline(kept);
      const a: Node = start ?? { x: curve[0]!, y: curve[1]! };
      const b: Node = "x" in target ? target : { x: p.x, y: p.y };
      const line = Line.of({ from: a, to: b, curve, profile });
      if (line.length < SHORTEST) continue;
      const n = curve.length;
      const angle = Math.atan2(curve[n - 3]! - p.y, curve[n - 4]! - p.x);
      let arms: number[];
      if ("x" in target) arms = this.arms(target);
      else {
        const { tx, ty } = target.line.at(target.s);
        arms = [Math.atan2(ty, tx), Math.atan2(-ty, -tx)];
      }
      if (!this.clearOfArms(angle, arms)) continue;
      if (start && !this.clearOfArms(Math.atan2(curve[3]! - start.y, curve[2]! - start.x), this.arms(start))) continue;
      if (this.sound(line, b, start, free)) return { line, profile, start, end: target };
    }
    return null;
  }

  /** Whether a new street crosses nothing on its way, stays in the town and hits no building. */
  private sound(line: Line, end: Node, start: Node | null, free: (ax: number, ay: number, bx: number, by: number, half: number) => boolean): boolean {
    const atEnds = (x: number, y: number): boolean =>
      (x - end.x) ** 2 + (y - end.y) ** 2 < 4 || (start !== null && (x - start.x) ** 2 + (y - start.y) ** 2 < 16);
    const q = line.points;
    for (let i = 0; i + 3 < q.length; i += 2) {
      const ax = q[i]!, ay = q[i + 1]!, bx = q[i + 2]!, by = q[i + 3]!;
      if (this.crossing(ax, ay, bx, by, atEnds) || !free(ax, ay, bx, by, line.half)) return false;
      if (!atEnds(bx, by) && !this.grid.within(bx, by)) return false;
    }
    return true;
  }

  /** A new street between two nodes. */
  add(curve: readonly number[], from: Node, to: Node, profile: RoadProfile): Line {
    const line = Line.of({ from, to, curve, profile });
    this.index(line);
    return line;
  }

  node(x: number, y: number): Node {
    const node = { x, y };
    this.nodes.push(node);
    return node;
  }

  /** Makes what was proposed, splitting the street it meets; returns the new street's line. */
  commit(proposal: Proposal): Line {
    const { line, profile, start, end } = proposal;
    const curve = line.street!.curve;
    let to: Node;
    if ("x" in end) to = end;
    else {
      to = this.node(curve[curve.length - 2]!, curve[curve.length - 1]!);
      const old = end.line.street;
      if (!old) end.line.nodes.push(to);
      else {
        const [a, b] = cut(old.curve, end.line.at(end.s).u);
        // Exactly the same point, so that the three streets share it.
        a.splice(a.length - 2, 2, to.x, to.y);
        b.splice(0, 2, to.x, to.y);
        end.line.gone = true;
        this.add(a, old.from, to, old.profile);
        this.add(b, to, old.to, old.profile);
      }
    }
    return this.add(curve, start ?? this.node(curve[0]!, curve[1]!), to, profile);
  }
}
