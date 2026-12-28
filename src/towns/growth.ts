/**
 * The growth layout, after Emilien and others 2012: places for houses are tried
 * one by one, scored by what draws people there, and each that is far from a
 * road gets a path to one. See docs/design/towns-growth.md.
 */
import { PRESETS, type RoadProfile } from "../roads/profile.ts";
import { CELL, distanceToSegment, Grid, Line, meet, Network, REACHED, Router, thin, type Node } from "./paths.ts";
import type { BuildingKind, GrowthSettings, Layout, Looks, Lot, Plan, Point, Site, Street } from "./types.ts";

/** Metres of ground sampled around the outline. */
const MARGIN_CELLS = 4;
const MOST_CELLS = 400_000;
/** Least distance from water, and height above it. */
const DRY = 8;
const ABOVE = 1.5;
/** Most the ground may fall under a building. */
const FALL = 2.5;
/** A house further from a road than this gets a path. */
const NEAR_ROAD = 25;
/** Steepest a path climbs. */
const SLOPE = 0.15;
/** Room between a building and the edge of a roadway. */
const VERGE = 1.5;
/** Room between buildings, and between a farm's and others. */
const GAP = 2;
const FARM_GAP = 5;
const GREEN = 18;
/** The clearing reaches this far past the buildings, in at most this many points. */
const CLEARING = 20;
const CLEARING_POINTS = 48;
/** Passes over the candidates; from `SURE` on, the draw no longer refuses. */
const PASSES = 16;
const SURE = 12;

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A number from 0 to 1 for one use `k` of a hash. */
const unit = (h: number, k: number): number => mix(h, k) / 4294967296;
const clamp = (v: number): number => Math.max(0, Math.min(1, v));

/** A rectangle on the ground: a building's footprint, or the green. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly yaw: number;
  readonly width: number;
  readonly depth: number;
  /** The way its front looks. */
  readonly fx: number;
  readonly fy: number;
  readonly gap: number;
}

const box = (x: number, y: number, yaw: number, width: number, depth: number, gap: number): Box =>
  ({ x, y, yaw, width, depth, gap, fx: Math.cos(yaw), fy: Math.sin(yaw) });

/** Radius of the circle around it. */
const radiusOf = (b: Box): number => Math.sqrt(b.width * b.width + b.depth * b.depth) / 2;

/** Whether two boxes come nearer than `gap`, by their separating axes. */
function overlap(a: Box, b: Box, gap: number): boolean {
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
function reaches(b: Box, ax: number, ay: number, bx: number, by: number, room: number): boolean {
  // In the box's frame: u along the front, v the way it looks.
  const au = (ay - b.y) * b.fx - (ax - b.x) * b.fy, av = (ax - b.x) * b.fx + (ay - b.y) * b.fy;
  const bu = (by - b.y) * b.fx - (bx - b.x) * b.fy, bv = (bx - b.x) * b.fx + (by - b.y) * b.fy;
  const hu = b.width / 2, hv = b.depth / 2;
  const out = (u: number, v: number): number => Math.sqrt(Math.max(0, Math.abs(u) - hu) ** 2 + Math.max(0, Math.abs(v) - hv) ** 2);
  if (out(au, av) < room || out(bu, bv) < room) return true;
  for (let corner = 0; corner < 4; corner++) {
    const u = corner & 1 ? hu : -hu, v = corner & 2 ? hv : -hv;
    if (distanceToSegment(u, v, au, av, bu, bv) < room) return true;
  }
  // Right through it: across one of its two middle lines, inside it.
  return meet(au, av, bu, bv, -hu, 0, hu, 0) >= 0 || meet(au, av, bu, bv, 0, -hv, 0, hv) >= 0;
}

const BUCKET = 32;
/** More than any radius of a box. */
const LARGEST = 24;

/** Boxes by where they are. */
class Boxes {
  private readonly buckets = new Map<number, Box[]>();

  add(b: Box): void {
    const key = Math.floor(b.x / BUCKET) * 65536 + Math.floor(b.y / BUCKET);
    const bucket = this.buckets.get(key);
    if (bucket) bucket.push(b);
    else this.buckets.set(key, [b]);
  }

  /** Whether `hit` holds for any box that may reach into the rectangle. */
  some(left: number, low: number, right: number, high: number, hit: (b: Box) => boolean): boolean {
    for (let x = Math.floor((left - LARGEST) / BUCKET); x <= Math.floor((right + LARGEST) / BUCKET); x++) {
      for (let y = Math.floor((low - LARGEST) / BUCKET); y <= Math.floor((high + LARGEST) / BUCKET); y++) {
        if (this.buckets.get(x * 65536 + y)?.some(hit)) return true;
      }
    }
    return false;
  }
}

interface Size {
  readonly kind: BuildingKind;
  readonly width: number;
  readonly depth: number;
}

/** Buildings that stand or fall together: one, or a farm. */
type Group = { readonly box: Box; readonly lot: Lot }[];

/** Gives the buildings to set beside a street, the first of them at `front`, or null if they do not fit. */
type Arrange = (front: (size: Size) => Box, street: Line | null) => Group | null;

class Village {
  private readonly grid: Grid;
  private readonly router: Router;
  private readonly network: Network;
  private readonly boxes = new Boxes();
  private readonly groups: Group[] = [];
  /** Metres from each cell to the nearest dwelling. */
  private readonly neighbour: Float32Array;
  /** Candidates that no path or no room was found for. */
  private readonly dead: Uint8Array;
  private readonly cells: number[] = [];
  private middle = 0;
  /** About how far the village reaches from its middle. */
  private readonly extent: number;

  constructor(
    private readonly site: Site,
    private readonly seed: number,
    private readonly settings: GrowthSettings,
    private readonly looks: Looks,
    left: number,
    low: number,
    cols: number,
    rows: number,
  ) {
    const grid = new Grid(left, low, cols, rows);
    this.grid = grid;
    this.sample();
    this.router = new Router(grid);
    this.network = new Network(grid, site.roads);
    this.neighbour = new Float32Array(grid.size).fill(Infinity);
    this.dead = new Uint8Array(grid.size);
    this.extent = Math.sqrt(settings.houses) * (26 - 10 * settings.closeness);
    for (const t of site.taken) this.block(box(t.x, t.y, t.yaw, t.width, t.depth, GAP));
  }

  private sample(): void {
    const { grid, site } = this;
    const { cols, rows, i0, j0, inside } = grid;
    const outline = site.outline;
    // Scan lines through the cell middles.
    for (let j = 0; j < rows; j++) {
      const y = (j0 + j + 0.5) * CELL;
      const across: number[] = [];
      for (let k = 0; k < outline.length; k++) {
        const a = outline[k]!, b = outline[(k + 1) % outline.length]!;
        if (a[1] > y !== b[1] > y) across.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      across.sort((a, b) => a - b);
      for (let k = 0; k + 1 < across.length; k += 2) {
        const from = Math.ceil(across[k]! / CELL - 0.5) - i0, to = Math.floor(across[k + 1]! / CELL - 0.5) - i0;
        for (let i = Math.max(0, from); i <= Math.min(cols - 1, to); i++) inside[j * cols + i] = 1;
      }
    }
    const wanted = new Uint8Array(grid.size);
    for (let c = 0; c < grid.size; c++) {
      if (!inside[c]) continue;
      this.cells.push(c);
      const i = c % cols, j = (c - i) / cols;
      for (let y = Math.max(0, j - MARGIN_CELLS); y <= Math.min(rows - 1, j + MARGIN_CELLS); y++) {
        wanted.fill(1, y * cols + Math.max(0, i - MARGIN_CELLS), y * cols + Math.min(cols - 1, i + MARGIN_CELLS) + 1);
      }
    }
    for (let c = 0; c < grid.size; c++) {
      if (!wanted[c]) continue;
      grid.height[c] = site.height(grid.x(c), grid.y(c));
      grid.water[c] = site.water(grid.x(c), grid.y(c));
    }
  }

  private slope(x: number, y: number): number {
    const { grid } = this;
    const h = grid.height;
    const gx = grid.sample(h, x + 4, y) - grid.sample(h, x - 4, y);
    const gy = grid.sample(h, x, y + 4) - grid.sample(h, x, y - 4);
    return Math.sqrt(gx * gx + gy * gy) / 8;
  }

  /** Far enough from water, and high enough above it. */
  private dry(x: number, y: number): boolean {
    const { grid } = this;
    const water = grid.sample(grid.water, x, y);
    if (water < DRY) return false;
    if (water > 20) return true;
    const gx = grid.sample(grid.water, x + CELL, y) - grid.sample(grid.water, x - CELL, y);
    const gy = grid.sample(grid.water, x, y + CELL) - grid.sample(grid.water, x, y - CELL);
    const g = Math.sqrt(gx * gx + gy * gy);
    if (!(g > 0) || g === Infinity) return true;
    // The ground at the water's edge stands in for its level.
    const shore = grid.sample(grid.height, x - (gx / g) * water, y - (gy / g) * water);
    return !(grid.sample(grid.height, x, y) - shore < ABOVE);
  }

  /** How high a point stands over the ground 80 m around, 0 to 1. */
  private domination(x: number, y: number): number {
    const { grid } = this;
    let sum = 0, count = 0;
    for (let k = 0; k < 8; k++) {
      const h = grid.sample(grid.height, x + 80 * Math.cos((k * Math.PI) / 4), y + 80 * Math.sin((k * Math.PI) / 4));
      if (Number.isNaN(h)) continue;
      sum += h;
      count++;
    }
    return count === 0 ? 0 : clamp((grid.sample(grid.height, x, y) - sum / count) / 6);
  }

  /** What the land itself offers at a point: the weighted scores, and their weights. */
  private land(x: number, y: number, slope: number): [number, number] {
    const { grid, settings } = this;
    const { steepest, water, high } = settings;
    let sum = 0.7 * clamp(1 - (slope - 0.04) / Math.max(0.01, steepest - 0.04)), weight = 0.7;
    if (water > 0) {
      sum += 2 * water * clamp(1 - (grid.sample(grid.water, x, y) - DRY) / 150);
      weight += 2 * water;
    }
    if (high > 0) {
      sum += 2 * high * this.domination(x, y);
      weight += 2 * high;
    }
    return [sum, weight];
  }

  /** Whether a street of this half width may run from a to b. */
  private readonly free = (ax: number, ay: number, bx: number, by: number, half: number): boolean =>
    !this.boxes.some(Math.min(ax, bx) - half - VERGE, Math.min(ay, by) - half - VERGE, Math.max(ax, bx) + half + VERGE, Math.max(ay, by) + half + VERGE,
      (b) => reaches(b, ax, ay, bx, by, half + VERGE));

  /** Whether a street there already, or about to be, runs too near a box. */
  private crossed(b: Box, proposed: Line | null): boolean {
    const hit = (line: Line, i: number): boolean => {
      const p = line.points;
      return reaches(b, p[2 * i]!, p[2 * i + 1]!, p[2 * i + 2]!, p[2 * i + 3]!, line.half + VERGE);
    };
    const r = radiusOf(b) + 12;
    if (this.network.some(b.x - r, b.y - r, b.x + r, b.y + r, hit)) return true;
    if (proposed) for (let i = 0; 2 * i + 3 < proposed.points.length; i++) if (hit(proposed, i)) return true;
    return false;
  }

  private fits(b: Box, street: Line | null): boolean {
    const { grid } = this;
    let lowest = Infinity, highest = -Infinity;
    for (let k = 0; k < 5; k++) {
      // The corners and the middle.
      const u = k === 4 ? 0 : (k & 1 ? 0.5 : -0.5) * b.width, v = k === 4 ? 0 : (k & 2 ? 0.5 : -0.5) * b.depth;
      const x = b.x + b.fx * v - b.fy * u, y = b.y + b.fy * v + b.fx * u;
      if (!grid.within(x, y) || !this.dry(x, y)) return false;
      const h = grid.sample(grid.height, x, y);
      lowest = Math.min(lowest, h);
      highest = Math.max(highest, h);
    }
    if (highest - lowest > FALL || this.slope(b.x, b.y) > this.settings.steepest) return false;
    const r = radiusOf(b) + FARM_GAP;
    if (this.boxes.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, Math.max(b.gap, o.gap)))) return false;
    return !this.crossed(b, street);
  }

  /** Keeps later buildings and paths off a box. */
  private block(b: Box): void {
    this.boxes.add(b);
    const { grid } = this;
    const r = radiusOf(b) + 4;
    for (let y = b.y - r; y <= b.y + r + CELL; y += CELL) {
      for (let x = b.x - r; x <= b.x + r + CELL; x += CELL) {
        const c = grid.at(x, y);
        if (c < 0) continue;
        const dx = grid.x(c) - b.x, dy = grid.y(c) - b.y;
        if (Math.abs(dy * b.fx - dx * b.fy) < b.width / 2 + 4 && Math.abs(dx * b.fx + dy * b.fy) < b.depth / 2 + 4) grid.blocked[c] = 1;
      }
    }
  }

  private dwelt(x: number, y: number): void {
    const { grid, neighbour } = this;
    const reach = 23;
    const c = grid.at(x, y), ci = c % grid.cols, cj = (c - ci) / grid.cols;
    for (let j = Math.max(0, cj - reach); j <= Math.min(grid.rows - 1, cj + reach); j++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(grid.cols - 1, ci + reach); i++) {
        const n = j * grid.cols + i;
        const d = Math.sqrt((grid.x(n) - x) ** 2 + (grid.y(n) - y) ** 2);
        if (d < neighbour[n]!) neighbour[n] = d;
      }
    }
  }

  /**
   * Sets buildings beside the road nearest to a cell, or beside the end of a new
   * path to it if none is within 25 m.
   */
  private settle(c: number, x: number, y: number, setback: number, hash: number, arrange: Arrange): Group | null {
    const { grid, network, router } = this;
    const beside = (line: Line, along: (size: Size) => number, side: number) => (size: Size): Box => {
      const q = line.at(along(size));
      const nx = -q.ty * side, ny = q.tx * side;
      const out = line.half + setback + size.depth / 2;
      return box(q.x + nx * out, q.y + ny * out, Math.atan2(-ny, -nx), size.width, size.depth, GAP);
    };
    const near = network.nearest(x, y, NEAR_ROAD);
    if (near) {
      const q = near.line.at(near.s);
      const side = q.tx * (y - q.y) - q.ty * (x - q.x) < 0 ? -1 : 1;
      return arrange(beside(near.line, () => near.s, side), null);
    }
    const end = router.spread(c, SLOPE, 400, (n) => grid.road[n]! <= REACHED);
    const goal = end < 0 ? null : network.nearest(grid.x(end), grid.y(end), REACHED + 1);
    if (goal) {
      const q = goal.line.at(goal.s);
      const proposal = network.propose(router.way(end), [q.x, q.y], null, PRESETS.Track, this.free);
      if (proposal) {
        const { line } = proposal;
        const first = unit(hash, 20) < 0.5 ? -1 : 1;
        for (const side of [first, -first]) {
          const group = arrange(beside(line, (size) => Math.min(line.length, size.width / 2 + 1), side), line);
          if (!group) continue;
          network.commit(proposal);
          return group;
        }
      }
    }
    this.dead[c] = 1;
    return null;
  }

  private keep(group: Group): void {
    this.groups.push(group);
    for (const { box: b } of group) this.block(b);
  }

  private lot(b: Box, kind: BuildingKind, hash: number): { box: Box; lot: Lot } {
    const { storeysFrom: from, storeysTo: to } = this.looks;
    const storeys = kind === "house" ? from + Math.floor(unit(hash, 21) * (to - from + 1)) : kind === "large" ? to : 1;
    return { box: b, lot: { x: b.x, y: b.y, yaw: b.yaw, width: b.width, depth: b.depth, storeys, kind, seed: mix(hash, 9) } };
  }

  /** A house, full size or else smaller. */
  private house(hash: number): Arrange {
    const large = unit(hash, 22) < 0.12;
    const kind: BuildingKind = large ? "large" : "house";
    const width = large ? 10 + 4 * unit(hash, 23) : 7 + 4 * unit(hash, 23);
    const depth = large ? 12 + 4 * unit(hash, 24) : 8 + 6 * unit(hash, 24);
    const sizes: Size[] = [{ kind, width, depth }, { kind: "house", width: Math.max(7, width * 0.75), depth: Math.max(8, depth * 0.75) }];
    return (front, street) => {
      for (const size of sizes) {
        const b = front(size);
        if (this.fits(b, street)) return [this.lot(b, size.kind, hash)];
      }
      return null;
    };
  }

  /** A farmhouse, a barn beside it across the yard, and maybe a shed behind. */
  private farm(hash: number): Arrange {
    const house: Size = { kind: "house", width: 7 + 4 * unit(hash, 23), depth: 8 + 6 * unit(hash, 24) };
    const long = 16 + 10 * unit(hash, 25), broad = 10 + 4 * unit(hash, 26);
    const wide = 3 + 2 * unit(hash, 27), deep = 4 + 2 * unit(hash, 28);
    return (front, street) => {
      const first = front(house);
      const home = box(first.x, first.y, first.yaw, first.width, first.depth, FARM_GAP);
      if (!this.fits(home, street)) return null;
      const { x, y, yaw, fx, fy } = home;
      for (const side of [1, -1]) {
        const out = home.width / 2 + 8 + broad / 2, back = Math.max(0, long / 2 - home.depth / 2);
        const barn = box(x - fy * out * side - fx * back, y + fx * out * side - fy * back, yaw - (side * Math.PI) / 2, long, broad, FARM_GAP);
        if (!this.fits(barn, street)) continue;
        const group = [this.lot(home, "house", hash), this.lot(barn, "barn", mix(hash, 1))];
        const behind = home.depth / 2 + 8 + deep / 2;
        const shed = box(x - fx * behind, y - fy * behind, yaw, wide, deep, FARM_GAP);
        if (unit(hash, 29) < 0.6 && this.fits(shed, street)) group.push(this.lot(shed, "shed", mix(hash, 2)));
        return group;
      }
      return null;
    };
  }

  private hashOf(c: number): number {
    const { grid } = this;
    return mix(mix(mix(this.seed, 0x746f776e), grid.i0 + (c % grid.cols)), grid.j0 + Math.floor(c / grid.cols));
  }

  /** Whether the roads that were there come into the outline. */
  private entered(): boolean {
    return this.site.roads.some((road) => road.points.some((b, i) => {
      const a = road.points[i - 1] ?? b;
      const steps = Math.max(1, Math.ceil(Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) / CELL));
      for (let k = 0; k <= steps; k++) {
        if (this.grid.within(a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps)) return true;
      }
      return false;
    }));
  }

  /** The best place for the village's middle, or -1 if nothing can be built anywhere. */
  private findMiddle(entered: boolean): number {
    const { grid, cells } = this;
    let sx = 0, sy = 0;
    for (const c of cells) {
      sx += grid.x(c);
      sy += grid.y(c);
    }
    sx /= cells.length;
    sy /= cells.length;
    let widest = 1;
    for (const c of cells) widest = Math.max(widest, (grid.x(c) - sx) ** 2 + (grid.y(c) - sy) ** 2);
    widest = Math.sqrt(widest);
    let best = -1, most = -Infinity;
    for (const c of cells) {
      const x = grid.x(c), y = grid.y(c);
      const slope = this.slope(x, y);
      if (grid.blocked[c] || slope > this.settings.steepest || !this.dry(x, y)) continue;
      let value = this.land(x, y, slope)[0] + 1.5 * (1 - Math.sqrt((x - sx) ** 2 + (y - sy) ** 2) / widest);
      if (entered && grid.road[c]! < 50) value += 1;
      if (value > most) {
        best = c;
        most = value;
      }
    }
    return best;
  }

  /** The point of the outline nearest to a point. */
  private onOutline(x: number, y: number): Point {
    const outline = this.site.outline;
    let best: Point = outline[0]!, distance = Infinity;
    for (let k = 0; k < outline.length; k++) {
      const a = outline[k]!, b = outline[(k + 1) % outline.length]!;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1));
      const d = (x - a[0] - dx * t) ** 2 + (y - a[1] - dy * t) ** 2;
      if (d < distance) {
        best = [a[0] + dx * t, a[1] + dy * t];
        distance = d;
      }
    }
    return best;
  }

  /** One track through the middle, to two points on the outline. */
  private firstRoad(): void {
    const { grid, router, middle } = this;
    const mx = grid.x(middle), my = grid.y(middle);
    const { cols } = grid;
    const edge = this.cells.filter((c) => !grid.inside[c - 1] || !grid.inside[c + 1] || !grid.inside[c - cols] || !grid.inside[c + cols]);
    let furthest = 0;
    for (const c of edge) furthest = Math.max(furthest, Math.sqrt((grid.x(c) - mx) ** 2 + (grid.y(c) - my) ** 2));
    // A steeper climb is taken only where the track would else not get out.
    for (const slope of [SLOPE, 2 * SLOPE]) {
      router.spread(middle, slope, Infinity, () => false);
      /** The cheapest far point of the outline for its distance, that looks away enough from `from`. */
      const gate = (from: number, cosine: number): number => {
        let best = -1, least = Infinity;
        const fx = from < 0 ? 0 : grid.x(from) - mx, fy = from < 0 ? 0 : grid.y(from) - my;
        for (const c of edge) {
          const dx = grid.x(c) - mx, dy = grid.y(c) - my;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < 0.4 * furthest || (from >= 0 && (dx * fx + dy * fy) / (d * Math.sqrt(fx * fx + fy * fy)) > cosine)) continue;
          const cost = router.costOf(c) / d;
          if (cost < least) {
            best = c;
            least = cost;
          }
        }
        return best;
      };
      const a = gate(-1, 0);
      if (a < 0) continue;
      let b = gate(a, -0.5);
      if (b < 0) b = gate(a, 0.5);
      const first = router.way(a), second = b < 0 ? [middle] : router.way(b);
      // Where both leave the middle the same way, the track turns off before it.
      let shared = 0;
      while (shared + 1 < Math.min(first.length, second.length) && first[shared + 1] === second[shared + 1]) shared++;
      const way = [...first.slice(shared).reverse(), ...second.slice(shared + 1)];
      if (way.length < 3) continue;
      const end = way[way.length - 1]!;
      const to: Point = b < 0 ? [grid.x(end), grid.y(end)] : this.onOutline(grid.x(end), grid.y(end));
      this.network.track(way, this.onOutline(grid.x(way[0]!), grid.y(way[0]!)), to, PRESETS["Gravel road"]);
      return;
    }
  }

  /** The church or green, at the best place near the middle. */
  private setMiddle(): void {
    const { grid, middle, settings } = this;
    if (settings.middle === "none") return;
    const mx = grid.x(middle), my = grid.y(middle);
    const ranked: [number, number][] = [];
    for (const c of this.cells) {
      const x = grid.x(c), y = grid.y(c);
      const d = Math.sqrt((x - mx) ** 2 + (y - my) ** 2);
      if (d > 70 || grid.road[c]! < 4 || !this.dry(x, y)) continue;
      const slope = this.slope(x, y);
      if (slope <= settings.steepest) ranked.push([this.land(x, y, slope)[0] - d / 70, c]);
    }
    ranked.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const church = settings.middle === "church";
    for (const [, c] of ranked.slice(0, 40)) {
      const hash = this.hashOf(c);
      const size: Size = church
        ? { kind: "church", width: 9 + 3 * unit(hash, 23), depth: 20 + 8 * unit(hash, 24) }
        : { kind: "house", width: GREEN, depth: GREEN };
      const group = this.settle(c, grid.x(c), grid.y(c), church ? 8 : VERGE + 1, hash, (front, street) => {
        const b = front(size);
        return this.fits(b, street) ? [this.lot(b, size.kind, hash)] : null;
      });
      if (!group) continue;
      // The green is only room that is kept.
      if (church) this.keep(group);
      else this.block(group[0]!.box);
      return;
    }
  }

  /** Passes over the candidates until there are `wanted` dwellings or no more come. */
  private populate(candidates: readonly number[], wanted: number, farms: boolean): void {
    const { grid, settings, neighbour, dead, extent, middle } = this;
    const { closeness, steepest } = settings;
    const mx = grid.x(middle), my = grid.y(middle);
    // The distance to a neighbour that draws most, and the least.
    const best = farms ? 60 : 45 - 25 * closeness, least = farms ? 30 : 10;
    let count = 0;
    for (let pass = 0; pass < PASSES && count < wanted; pass++) {
      const reach = extent * (1 + 0.3 * pass);
      for (const c of candidates) {
        if (count >= wanted) break;
        if (dead[c] || grid.blocked[c] || grid.road[c]! > 80 || grid.road[c]! < 4) continue;
        const hash = this.hashOf(c);
        const x = grid.x(c) + (unit(hash, 1) - 0.5) * CELL, y = grid.y(c) + (unit(hash, 2) - 0.5) * CELL;
        const d = Math.sqrt((x - mx) ** 2 + (y - my) ** 2);
        if (d > reach || (farms && d < extent * (0.8 - 0.1 * pass))) continue;
        const near = neighbour[c]!;
        if (near < least) continue;
        const slope = this.slope(x, y);
        if (!(slope <= steepest) || !grid.within(x, y) || !this.dry(x, y)) continue;
        let [sum, weight] = this.land(x, y, slope);
        // Accessibility: best 14 m from a road.
        sum += clamp(1 - Math.abs(grid.road[c]! - 14) / 16);
        // Sociability: nothing from far away.
        const social = near < best ? (near - least) / (best - least) : clamp(1 - (near - best) / (2 * best));
        sum += (0.4 + closeness) * social;
        // Houses draw to the middle, farms to the edge.
        sum += 0.8 * clamp(farms ? d / extent - 0.5 : 1 - d / reach);
        weight += 1 + 0.4 + closeness + 0.8;
        if (pass < SURE && unit(hash, 40 + pass) >= (sum / weight) ** 2) continue;
        const group = this.settle(c, x, y, 3 + 5 * unit(hash, 3), hash, farms ? this.farm(hash) : this.house(hash));
        if (!group) continue;
        this.keep(group);
        this.dwelt(group[0]!.box.x, group[0]!.box.y);
        count++;
      }
    }
  }

  /** Joins places that are near by air but far by road, where a cheap way is. */
  private joinNear(most: number): void {
    const { grid, network, router } = this;
    let made = 0;
    for (let i = 0; i < network.nodes.length && made < most; i++) {
      const a = network.nodes[i]!;
      let far: Map<Node, number> | null = null;
      for (let j = i + 1; j < network.nodes.length; j++) {
        const b = network.nodes[j]!;
        const air = Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
        if (air >= 80 || air < 20) continue;
        far ??= this.byRoad(a);
        if ((far.get(b) ?? Infinity) <= 4 * air) continue;
        const from = grid.at(a.x, a.y), to = grid.at(b.x, b.y);
        if (from < 0 || to < 0) continue;
        if (router.spread(from, SLOPE, 2 * air + 40, (c) => c === to, to) < 0) continue;
        const proposal = network.propose(router.way(to), [b.x, b.y], a, PRESETS.Track, this.free);
        if (!proposal) continue;
        network.commit(proposal);
        made++;
        break;
      }
    }
  }

  /** Metres along streets and roads from one node to all that it reaches. */
  private byRoad(start: Node): Map<Node, number> {
    const links = new Map<Node, [Node, number][]>();
    const link = (a: Node, b: Node, d: number): void => {
      for (const [from, to] of [[a, b], [b, a]] as const) {
        const list = links.get(from);
        if (list) list.push([to, d]);
        else links.set(from, [[to, d]]);
      }
    };
    for (const line of this.network.lines) {
      if (line.gone) continue;
      if (line.street) link(line.street.from, line.street.to, line.length);
      else {
        const on = line.nodes.map((node) => [this.network.along(line, node), node] as const).sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < on.length; i++) link(on[i - 1]![1], on[i]![1], on[i]![0] - on[i - 1]![0]);
      }
    }
    const distance = new Map<Node, number>([[start, 0]]);
    const open = new Set<Node>([start]);
    while (open.size > 0) {
      let node = start, least = Infinity;
      for (const n of open) {
        if (distance.get(n)! < least) {
          node = n;
          least = distance.get(n)!;
        }
      }
      open.delete(node);
      for (const [next, d] of links.get(node) ?? []) {
        if (least + d >= (distance.get(next) ?? Infinity)) continue;
        distance.set(next, least + d);
        open.add(next);
      }
    }
    return distance;
  }

  /** A closed line 20 m around the buildings. */
  private clearing(lots: readonly Box[]): Point[] {
    const { grid } = this;
    const { cols, rows, i0, j0 } = grid;
    const mask = new Uint8Array(grid.size);
    for (const b of lots) {
      const r = radiusOf(b) + CLEARING;
      for (let y = b.y - r; y <= b.y + r + CELL; y += CELL) {
        for (let x = b.x - r; x <= b.x + r + CELL; x += CELL) {
          const c = grid.at(x, y);
          if (c >= 0 && reaches(b, grid.x(c), grid.y(c), grid.x(c), grid.y(c), CLEARING)) mask[c] = 1;
        }
      }
    }
    // The sides between a marked cell and an unmarked one, counterclockwise, as corner to corner.
    const stride = cols + 1;
    const sides = new Map<number, number[]>();
    const side = (from: number, to: number): void => {
      const list = sides.get(from);
      if (list) list.push(to);
      else sides.set(from, [to]);
    };
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const c = j * cols + i;
        if (!mask[c]) continue;
        const corner = j * stride + i;
        if (j === 0 || !mask[c - cols]) side(corner, corner + 1);
        if (i === cols - 1 || !mask[c + 1]) side(corner + 1, corner + stride + 1);
        if (j === rows - 1 || !mask[c + cols]) side(corner + stride + 1, corner + stride);
        if (i === 0 || !mask[c - 1]) side(corner + stride, corner);
      }
    }
    const outlines: Point[][] = [];
    for (const [first, list] of sides) {
      while (list.length > 0) {
        const loop: Point[] = [];
        let at = first, area = 0;
        do {
          const next = sides.get(at)!.pop()!;
          const p: Point = [(i0 + (at % stride)) * CELL, (j0 + Math.floor(at / stride)) * CELL];
          const q: Point = [(i0 + (next % stride)) * CELL, (j0 + Math.floor(next / stride)) * CELL];
          loop.push(p);
          area += p[0] * q[1] - q[0] * p[1];
          at = next;
        } while (at !== first);
        // The other way round is a hole.
        if (area > 0) outlines.push(loop);
      }
    }
    const one = outlines.length === 1;
    let line = one ? outlines[0]! : hull(lots.flatMap(corners));
    for (let tolerance = 4; line.length > CLEARING_POINTS || (one && tolerance === 4); tolerance *= 1.5) {
      // Thinned as two open halves, split at the point furthest from the first.
      const [x, y] = line[0]!;
      let half = 0, furthest = 0;
      line.forEach((p, i) => {
        const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
        if (d > furthest) {
          half = i;
          furthest = d;
        }
      });
      const keep = (): boolean => false;
      line = [...thin(line.slice(0, half + 1), tolerance, keep), ...thin([...line.slice(half), line[0]!], tolerance, keep).slice(1, -1)];
    }
    return line;
  }

  /** Why no house stands, for the user. */
  private why(): string {
    const { grid, cells, settings } = this;
    let wet = 0, steep = 0;
    for (const c of cells) {
      if (grid.water[c]! < DRY) wet++;
      else if (this.slope(grid.x(c), grid.y(c)) > settings.steepest) steep++;
    }
    if (wet > 0.9 * cells.length) return "The outline is all water.";
    if (wet + steep > 0.8 * cells.length) return "The ground here is too steep or too wet to build on.";
    return "No house found room here. Try a larger outline or steeper ground.";
  }

  make(): Plan {
    const { settings } = this;
    const entered = this.entered();
    this.middle = this.findMiddle(entered);
    if (this.middle < 0) return nothing(this.why());
    if (!entered) this.firstRoad();
    this.setMiddle();
    const candidates = this.cells.map((c) => [mix(this.hashOf(c), 4), c] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, c]) => c);
    const farms = Math.round(settings.houses * settings.farms);
    this.populate(candidates, settings.houses - farms, false);
    this.populate(candidates, farms, true);
    this.joinNear(Math.ceil(this.groups.length / 15));

    // Once more against all streets.
    const standing = this.groups.filter((group) => group.every(({ box: b }) => !this.crossed(b, null)));
    if (standing.every((group) => group[0]!.lot.kind === "church")) return nothing(this.why());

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
    const streets: Street[] = [];
    for (const { street, gone } of this.network.lines) {
      if (!street || gone) continue;
      const { curve } = street;
      const controls: Point[] = [];
      for (let k = 2; k < curve.length - 2; k += 2) controls.push([curve[k]!, curve[k + 1]!]);
      const profile: RoadProfile = street.profile;
      streets.push({ from: number(street.from), to: number(street.to), controls, profile });
    }
    const buildings = standing.flat();
    return { nodes, streets, lots: buildings.map((b) => b.lot), clearing: this.clearing(buildings.map((b) => b.box)), problem: null };
  }
}

const corners = (b: Box): Point[] => [-1, 1].flatMap((u) => [-1, 1].map((v): Point => {
  const across = u * (b.width / 2 + CLEARING), ahead = v * (b.depth / 2 + CLEARING);
  return [b.x + b.fx * ahead - b.fy * across, b.y + b.fy * ahead + b.fx * across];
}));

/** The convex hull, counterclockwise. */
function hull(points: Point[]): Point[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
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
  return [...half(points), ...half(points.toReversed())];
}

const nothing = (problem: string): Plan => ({ nodes: [], streets: [], lots: [], clearing: [], problem });

function crossesItself(outline: readonly Point[]): boolean {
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

export const growth: Layout = (site, seed, settings, looks) => {
  const xs = site.outline.map((p) => p[0]), ys = site.outline.map((p) => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), low = Math.min(...ys), high = Math.max(...ys);
  if (site.outline.length < 3 || Math.max(right - left, high - low) < 40) return nothing("The outline is too small for a town.");
  if (crossesItself(site.outline)) return nothing("The outline crosses itself.");
  const margin = MARGIN_CELLS + 2;
  const i0 = Math.floor(left / CELL) - margin, j0 = Math.floor(low / CELL) - margin;
  const cols = Math.ceil(right / CELL) + margin - i0, rows = Math.ceil(high / CELL) + margin - j0;
  if (cols * rows > MOST_CELLS) return nothing("The outline is too large for a village.");
  return new Village(site, seed, settings, looks, i0, j0, cols, rows).make();
};
