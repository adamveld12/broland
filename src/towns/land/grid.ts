/**
 * The grid that the land of a town is sampled on, and the cheapest way over it,
 * after Galin and others 2010.
 */
import { distanceToSegment, radiusOf, type Box } from "./geometry.ts";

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
/** How far from a road `Grid.road` is known. */
const ROAD_REACH = 96;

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
export function isJump(grid: Grid, a: number, b: number): boolean {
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
