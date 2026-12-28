/**
 * The farmland layout: lone farms, dirt tracks to them, woods, and over the
 * rest a patchwork of fields with fences and hedges, in a few patches that
 * each lie their own way. No village.
 */
import { PRESETS } from "../roads/profile.ts";
import { crossesItself, farmstead, nothing, type Group, type Size } from "./growth.ts";
import {
  box, Boxes, CELL, clamp, DRY, Grid, inPolygon, mix, Network, overlap, radiusOf, REACHED, reaches, Router, thin, unit, VERGE,
  type Box,
} from "./paths.ts";
import { boxOf, cutFields, enclose, everywhere, farmYard, longAxis, plotOf, rectIn, sow, streetYaw, yards, type Field, type Piece } from "./plots.ts";
import { PLOTS, type FarmSettings, type Layout, type Looks, type Plan, type PlotKind, type Point, type Site } from "./types.ts";

/** Least and most an outline may be across, metres. */
const SMALLEST = 100;
const LARGEST = 3500;
/** Cells of ground around the outline. */
const MARGIN_CELLS = 6;
/** The land is sampled every this many cells, and water cell by cell within `SHORES` metres of it. */
const STRIDE = 3;
const SHORES = 40;
/** Most plots and farms. */
const MOST = 2000;
const MOST_FARMS = 200;
/** Metres between the places tried for farms, and the least between two farms. */
const TRIED = 48;
const APART = 200;
/** Steepest ground a farm stands on. */
const GENTLE = 0.18;
/** A farm this near a road stands beside it. */
const ROADSIDE = 80;
/** A track begins this far before the farmhouse's front, clear of the yard. */
const GATE = 14;
/** Steepest a track climbs, where it can. */
const SLOPE = 0.15;
/** Width of a patch of fields, and half the wild strip left between two. */
const PATCH = 900;
const JOINT = 2;
/** Metres a field grows by at a time into the room left beside it. */
const GROWN = 3;
/** Fields by kind where not pasture, as shares that add up to 1. */
const CROPS: readonly (readonly [PlotKind, number])[] = [
  ["wheat", 0.25 / 0.6], ["barley", 0.25], ["ploughed", 0.25], ["rapeseed", 0.05 / 0.6],
];

interface Farm {
  readonly group: Group;
  readonly home: Box;
  /** The ground its yard is to take. */
  readonly yard: Box;
  readonly hash: number;
  readonly roadside: boolean;
}

/** Smooth noise from 0 to 1, with about one rise and fall to a unit. */
function noise(seed: number, x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y);
  const u = (x - i) * (x - i) * (3 - 2 * (x - i)), v = (y - j) * (y - j) * (3 - 2 * (y - j));
  const at = (a: number, b: number): number => unit(mix(mix(seed, a), b), 0);
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

function areaOf(outline: readonly Point[]): number {
  let twice = 0;
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    twice += x * ny - nx * y;
  });
  return Math.abs(twice) / 2;
}

/** The part of a closed line where `nx x + ny y` is at most `most`. */
function clip(line: readonly Point[], nx: number, ny: number, most: number): Point[] {
  const out: Point[] = [];
  line.forEach((a, i) => {
    const b = line[(i + 1) % line.length]!;
    const da = a[0] * nx + a[1] * ny - most, db = b[0] * nx + b[1] * ny - most;
    if (da <= 0) out.push(a);
    if (da <= 0 !== db <= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return out;
}

/** Whether the piece of line from a to b, given in a rectangle's frame, enters it. */
function enters(au: number, av: number, bu: number, bv: number, hu: number, hv: number): boolean {
  let from = 0, to = 1;
  for (let axis = 0; axis < 2; axis++) {
    const a = axis ? av : au, d = (axis ? bv : bu) - a, half = axis ? hv : hu;
    if (d === 0) {
      if (Math.abs(a) > half) return false;
      continue;
    }
    const p = (-half - a) / d, q = (half - a) / d;
    from = Math.max(from, Math.min(p, q));
    to = Math.min(to, Math.max(p, q));
  }
  return from <= to;
}

/**
 * Whether the whole of a rectangle, and a metre round it, is in a closed line:
 * its middle is, and no side of the line enters it. Fields of two patches so
 * cannot overlap, not even by a corner.
 */
function contains(line: readonly Point[], b: Box): boolean {
  if (!inPolygon(line, b.x, b.y)) return false;
  const hu = b.width / 2 + 1, hv = b.depth / 2 + 1;
  return !line.some((p, i) => {
    const q = line[(i + 1) % line.length]!;
    const px = p[0] - b.x, py = p[1] - b.y, qx = q[0] - b.x, qy = q[1] - b.y;
    return enters(py * b.fx - px * b.fy, px * b.fx + py * b.fy, qy * b.fx - qx * b.fy, qx * b.fx + qy * b.fy, hu, hv);
  });
}

/**
 * Grows the fields of a patch, a little at a time each, into what the cutting
 * left open: along joints, woods, roads and the outline.
 */
function grow(pieces: readonly Piece[], yaw: number, longest: number, free: (b: Box) => boolean): void {
  const done = new Uint8Array(4 * pieces.length);
  for (let growing = true; growing;) {
    growing = false;
    pieces.forEach((p, i) => {
      for (let k = 0; k < 4; k++) {
        if (done[4 * i + k]) continue;
        // The strip it would gain on side k.
        const { a0, a1, b0, b1, seed } = p;
        const strip = k === 0 ? { a0: a0 - GROWN, a1: a0, b0, b1, seed } : k === 1 ? { a0: a1, a1: a1 + GROWN, b0, b1, seed }
          : k === 2 ? { a0, a1, b0: b0 - GROWN, b1: b0, seed } : { a0, a1, b0: b1, b1: b1 + GROWN, seed };
        if ((k < 2 ? a1 - a0 : b1 - b0) + GROWN <= longest
          && !pieces.some((o) => strip.a0 < o.a1 - 0.01 && strip.a1 > o.a0 + 0.01 && strip.b0 < o.b1 - 0.01 && strip.b1 > o.b0 + 0.01)
          && free(boxOf(strip, yaw))) {
          p.a0 = Math.min(a0, strip.a0);
          p.a1 = Math.max(a1, strip.a1);
          p.b0 = Math.min(b0, strip.b0);
          p.b1 = Math.max(b1, strip.b1);
          growing = true;
        } else {
          done[4 * i + k] = 1;
        }
      }
    });
  }
}

class Farmland {
  private readonly network: Network;
  /** Buildings, yards to be and other towns' ground: farms and tracks keep off. */
  private readonly solid = new Boxes();
  private readonly farms: Farm[] = [];
  private readonly cells: number[] = [];
  private readonly wood: Uint8Array;

  constructor(
    private readonly site: Site,
    private readonly outline: readonly Point[],
    private readonly grid: Grid,
    private readonly seed: number,
    private readonly settings: FarmSettings,
    private readonly looks: Looks,
  ) {
    this.sample();
    this.network = new Network(grid, site.roads);
    this.wood = new Uint8Array(grid.size);
    for (const t of site.taken) {
      const b = box(t.x, t.y, t.yaw, t.width, t.depth, VERGE);
      this.solid.add(b);
      grid.block(b);
    }
  }

  /** Sampled coarsely and filled in between, as the area is large. */
  private sample(): void {
    const { grid, site, outline } = this;
    const { cols, rows, i0, j0 } = grid;
    // Row by row, between the places where the outline crosses it.
    for (let j = 0; j < rows; j++) {
      const y = (j0 + j + 0.5) * CELL;
      const crossings: number[] = [];
      outline.forEach((b, k) => {
        const a = outline[(k + outline.length - 1) % outline.length]!;
        if (a[1] > y !== b[1] > y) crossings.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      });
      crossings.sort((a, b) => a - b);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const from = Math.max(0, Math.ceil(crossings[k]! / CELL - 0.5 - i0)), to = Math.min(cols - 1, Math.floor(crossings[k + 1]! / CELL - 0.5 - i0));
        for (let i = from; i <= to; i++) {
          grid.inside[j * cols + i] = 1;
          this.cells.push(j * cols + i);
        }
      }
    }
    const across = Math.floor((cols - 1) / STRIDE) + 2, down = Math.floor((rows - 1) / STRIDE) + 2;
    const height = new Float32Array(across * down), water = new Float32Array(across * down);
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        const x = (i0 + i * STRIDE + 0.5) * CELL, y = (j0 + j * STRIDE + 0.5) * CELL;
        height[j * across + i] = site.height(x, y);
        water[j * across + i] = site.water(x, y);
      }
    }
    for (let c = 0; c < grid.size; c++) {
      const i = c % cols, j = (c - i) / cols;
      const k = Math.floor(j / STRIDE) * across + Math.floor(i / STRIDE);
      const u = (i % STRIDE) / STRIDE, v = (j % STRIDE) / STRIDE;
      const mixed = (a: Float32Array): number =>
        (a[k]! * (1 - u) + a[k + 1]! * u) * (1 - v) + (a[k + across]! * (1 - u) + a[k + across + 1]! * u) * v;
      grid.height[c] = mixed(height);
      const a = water[k]!, b = water[k + 1]!, d = water[k + across]!, e = water[k + across + 1]!;
      // A river is narrower than the samples are apart.
      if (Math.min(a, b, d, e) < SHORES && Math.max(a, b, d, e) > -DRY) grid.water[c] = site.water(grid.x(c), grid.y(c));
      else {
        const between = mixed(water);
        grid.water[c] = Number.isFinite(between) ? between : a;
      }
    }
  }

  private fits(b: Box): boolean {
    const r = radiusOf(b) + 10;
    return this.grid.stands(b, GENTLE)
      && !this.solid.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, Math.max(b.gap, o.gap)))
      && !this.network.touches(b, VERGE);
  }

  /** Places are tried in an order that the roads weigh on, each far enough from the farms so far. */
  private settle(area: number): void {
    const { grid, settings, seed, network } = this;
    const wanted = Math.min(MOST_FARMS, Math.round((settings.farmDensity * area) / 1e6));
    if (wanted <= 0) return;
    const apart = Math.max(APART, 0.6 * Math.sqrt(area / wanted));
    const byRoads = clamp(settings.farmsByRoads);
    const roads = network.lines.flatMap((line) => line.points);
    const tried: { x: number; y: number; rx: number; ry: number; d: number; key: number; hash: number }[] = [];
    const xs = this.outline.map((p) => p[0]), ys = this.outline.map((p) => p[1]);
    const top = Math.max(...ys), right = Math.max(...xs);
    for (let j = Math.floor(Math.min(...ys) / TRIED); j * TRIED < top; j++) {
      for (let i = Math.floor(Math.min(...xs) / TRIED); i * TRIED < right; i++) {
        const hash = mix(mix(mix(seed, 0x6661726d), i), j);
        const x = (i + unit(hash, 1)) * TRIED, y = (j + unit(hash, 2)) * TRIED;
        if (!grid.within(x, y) || !grid.dry(x, y) || !(grid.slope(x, y) <= GENTLE)) continue;
        let d = Infinity, rx = x, ry = y;
        for (let k = 0; k < roads.length; k += 2) {
          const to = (roads[k]! - x) ** 2 + (roads[k + 1]! - y) ** 2;
          if (to < d) {
            d = to;
            rx = roads[k]!;
            ry = roads[k + 1]!;
          }
        }
        d = Math.sqrt(d);
        const weight = 0.02 + 1 - byRoads + byRoads * Math.exp(-d / 120);
        // Drawn without putting back, the likelier by weight the earlier.
        tried.push({ x, y, rx, ry, d, hash, key: -Math.log(1 - unit(hash, 3)) / weight });
      }
    }
    tried.sort((a, b) => a.key - b.key);
    for (const at of tried) {
      if (this.farms.length >= wanted) break;
      if (this.farms.some((f) => (f.home.x - at.x) ** 2 + (f.home.y - at.y) ** 2 < apart * apart)) continue;
      const near = at.d < ROADSIDE ? network.nearest(at.x, at.y, ROADSIDE) : null;
      let front: (size: Size) => Box;
      if (near) {
        const q = near.line.at(near.s);
        const side = q.tx * (at.y - q.y) - q.ty * (at.x - q.x) < 0 ? -1 : 1;
        const nx = -q.ty * side, ny = q.tx * side;
        front = (size) => {
          const out = near.line.half + 11 + 4 * unit(at.hash, 4) + size.depth / 2;
          return box(q.x + nx * out, q.y + ny * out, Math.atan2(-ny, -nx), size.width, size.depth, size.gap);
        };
      } else {
        // Towards the road, or any way without one.
        const yaw = at.d < Infinity ? Math.atan2(at.ry - at.y, at.rx - at.x) : 2 * Math.PI * unit(at.hash, 5);
        front = (size) => box(at.x, at.y, yaw, size.width, size.depth, size.gap);
      }
      const group = farmstead(at.hash, this.looks, front, (b) => this.fits(b));
      if (!group) continue;
      const home = group[0]!.box;
      const yard = rectIn(home, farmYard(home, group.map((g) => g.box)).wish);
      for (const b of [...group.map((g) => g.box), yard]) {
        this.solid.add(b);
        grid.block(b);
      }
      this.farms.push({ group, home, yard, hash: at.hash, roadside: near !== null });
    }
  }

  private readonly free = (ax: number, ay: number, bx: number, by: number, half: number): boolean =>
    !this.solid.some(Math.min(ax, bx) - half - VERGE, Math.min(ay, by) - half - VERGE, Math.max(ax, bx) + half + VERGE, Math.max(ay, by) + half + VERGE,
      (b) => reaches(b, ax, ay, bx, by, half + VERGE));

  /** A dirt track from each tracked farm to the nearest road or track; without any, from farm to farm. */
  private lay(): void {
    const { grid, network, settings } = this;
    const router = new Router(grid);
    const gate = ({ home }: Farm): Point => {
      const out = home.depth / 2 + GATE;
      return [home.x + home.fx * out, home.y + home.fy * out];
    };
    /** Points of roads and tracks in the outline, as x, y pairs: what a track can reach. */
    const ends: number[] = [];
    const reachable = (points: readonly number[]): void => {
      for (let k = 0; k < points.length; k += 2) if (grid.within(points[k]!, points[k + 1]!)) ends.push(points[k]!, points[k + 1]!);
    };
    for (const line of network.lines) reachable(line.points);
    const nearest = ([x, y]: Point): { x: number; y: number; d: number } => {
      const best = { x, y, d: Infinity };
      for (let k = 0; k < ends.length; k += 2) {
        const d = Math.sqrt((ends[k]! - x) ** 2 + (ends[k + 1]! - y) ** 2);
        if (d < best.d) {
          best.x = ends[k]!;
          best.y = ends[k + 1]!;
          best.d = d;
        }
      }
      return best;
    };
    const waiting = this.farms.filter((f) => !f.roadside && unit(f.hash, 50) < settings.tracked && grid.at(...gate(f)) >= 0);

    if (ends.length === 0) {
      // The two farms nearest to each other begin.
      const pairs: { a: Farm; b: Farm; d: number }[] = [];
      waiting.forEach((a, i) => {
        for (const b of waiting.slice(i + 1)) pairs.push({ a, b, d: Math.hypot(a.home.x - b.home.x, a.home.y - b.home.y) });
      });
      pairs.sort((p, q) => p.d - q.d);
      for (const { a, b, d } of pairs) {
        const from = gate(a), to = gate(b);
        const goal = grid.at(...to);
        if (router.spread(grid.at(...from), 2 * SLOPE, 4 * d + 200, (c) => c === goal, goal) < 0) continue;
        const way = router.way(goal);
        if (way.length < 3) continue;
        network.track(way.slice(1, -1), from, to, PRESETS.Track);
        reachable(network.lines[network.lines.length - 1]!.points);
        waiting.splice(waiting.indexOf(a), 1);
        waiting.splice(waiting.indexOf(b), 1);
        break;
      }
    }
    if (ends.length === 0) return;

    // The nearest first, so that those further out can join its track.
    while (waiting.length > 0) {
      let next = 0, goal = nearest(gate(waiting[0]!));
      for (let i = 1; i < waiting.length; i++) {
        const other = nearest(gate(waiting[i]!));
        if (other.d < goal.d) {
          next = i;
          goal = other;
        }
      }
      const [farm] = waiting.splice(next, 1);
      const [x, y] = gate(farm!);
      const from = grid.at(x, y);
      // A steeper climb is taken only where the track would else not get there.
      for (const slope of [SLOPE, 2 * SLOPE]) {
        const end = router.spread(from, slope, 4 * goal.d + 200, (c) => grid.road[c]! <= REACHED && grid.inside[c] === 1, grid.at(goal.x, goal.y));
        if (end < 0 || end === from) continue;
        const met = network.nearest(grid.x(end), grid.y(end), REACHED + 1);
        if (!met) continue;
        const q = met.line.at(met.s);
        const start = { x, y };
        const proposal = network.propose(router.way(end), [q.x, q.y], start, PRESETS.Track, this.free);
        if (!proposal) continue;
        reachable(network.commit(proposal).points);
        network.nodes.push(start);
        break;
      }
    }
  }

  /** Patches from noise, on steep ground and by water first, that together cover the share asked for. */
  private plant(): void {
    const { grid, settings, seed, cells } = this;
    const size = Math.max(CELL, settings.woodSize);
    const value = new Float32Array(grid.size);
    const land: number[] = [];
    for (const c of cells) {
      if (grid.water[c]! < 0) continue;
      const x = grid.x(c), y = grid.y(c);
      value[c] = noise(mix(seed, 200), x / size, y / size) + 0.35 * noise(mix(seed, 201), (3 * x) / size, (3 * y) / size)
        + 0.5 * clamp((grid.slope(x, y) - 0.08) / 0.2) + 0.25 * clamp(1 - grid.water[c]! / 80);
      land.push(c);
    }
    const count = Math.round(clamp(settings.wooded) * land.length);
    if (count === 0) return;
    const least = Float32Array.from(land, (c) => value[c]!).sort()[land.length - count]!;
    for (const c of land) if (value[c]! >= least) this.wood[c] = 1;
    // Not over the farms.
    for (const { yard } of this.farms) {
      const r = radiusOf(yard) + 12;
      for (let y = yard.y - r; y <= yard.y + r + CELL; y += CELL) {
        for (let x = yard.x - r; x <= yard.x + r + CELL; x += CELL) {
          const c = grid.at(x, y);
          if (c >= 0 && reaches(yard, grid.x(c), grid.y(c), grid.x(c), grid.y(c), 12)) this.wood[c] = 0;
        }
      }
    }
  }

  /** The way a patch's fields lie: as a road or track in it, or along the slope, or near the outline's axis. */
  private lie(patch: readonly Point[], axis: number, hash: number): number {
    const road = streetYaw(patch, this.network);
    if (road !== null) return road;
    const { grid } = this;
    let x = 0, y = 0;
    for (const p of patch) {
      x += p[0] / patch.length;
      y += p[1] / patch.length;
    }
    const gx = grid.sample(grid.height, x + 150, y) - grid.sample(grid.height, x - 150, y);
    const gy = grid.sample(grid.height, x, y + 150) - grid.sample(grid.height, x, y - 150);
    return Math.hypot(gx, gy) / 300 > 0.03 ? Math.atan2(gy, gx) + Math.PI / 2 : axis + 0.7 * (unit(hash, 6) - 0.5);
  }

  /** The patchworks of all patches, `side` being the usual side of a field. */
  private fields(side: number, boxes: Boxes): Field[] {
    const { grid, outline, network, settings, seed } = this;
    const arable = (x: number, y: number): boolean =>
      grid.dry(x, y) && !(grid.slope(x, y) > settings.steepest);
    // Woods end where a field does: cut round them, the fields would all come out small.
    const wooded = (b: Box): boolean => {
      let trees = 0, all = 0;
      everywhere(b, 8, (x, y) => {
        all++;
        if (this.wood[grid.at(x, y)] === 1) trees++;
        return true;
      });
      return trees > all / 2;
    };
    const clear = (b: Box): boolean => {
      const r = radiusOf(b) + 1;
      return !boxes.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, 1))
        && !network.touches(b, 1.5)
        && everywhere(b, 8, arable);
    };
    const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
    const left = Math.min(...xs), low = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - low;
    const across = Math.max(1, Math.round(wide / PATCH)), down = Math.max(1, Math.round(high / PATCH));
    const middles: Point[] = [];
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        const hash = mix(mix(mix(seed, 300), i), j);
        middles.push([left + ((i + 0.3 + 0.4 * unit(hash, 1)) * wide) / across, low + ((j + 0.3 + 0.4 * unit(hash, 2)) * high) / down]);
      }
    }
    const axis = longAxis(outline);
    const sizes = { long: 1.4 * side, short: Math.max(16, 0.18 * side), small: (0.8 * side) ** 2, trims: true };
    return middles.flatMap(([x, y], k) => {
      // Its patch is what of the outline is nearer to its middle than to any other.
      let patch = outline;
      for (const [ox, oy] of middles) {
        const d = Math.hypot(ox - x, oy - y);
        if (d === 0 || patch.length < 3) continue;
        const nx = (ox - x) / d, ny = (oy - y) / d;
        patch = clip(patch, nx, ny, (nx * (x + ox) + ny * (y + oy)) / 2 - JOINT);
      }
      if (patch.length < 3) return [];
      const hash = mix(mix(seed, 301), k);
      const yaw = this.lie(patch, axis, hash);
      const free = (b: Box): boolean => contains(patch, b) && clear(b);
      const { pieces } = cutFields(patch, yaw, sizes, hash, free);
      grow(pieces, yaw, sizes.long, free);
      return pieces.map((p): Field => ({ box: boxOf(p, yaw), seed: p.seed, kind: "meadow" })).filter((f) => !wooded(f.box));
    });
  }

  /** Why no field lies here, for the user. */
  private why(): string {
    const { grid, cells, settings } = this;
    let wet = 0, steep = 0;
    for (const c of cells) {
      if (grid.water[c]! < DRY) wet++;
      else if (grid.slope(grid.x(c), grid.y(c)) > settings.steepest) steep++;
    }
    if (wet > 0.9 * cells.length) return "The outline is all water.";
    if (wet + steep > 0.5 * cells.length) return "The ground here is too steep or too wet to farm.";
    return "No field found room here. Try a larger outline or smaller fields.";
  }

  make(): Plan {
    const { settings, seed, network } = this;
    const area = areaOf(this.outline);
    if (settings.farmsteads) {
      this.settle(area);
      if (settings.tracks) this.lay();
    }
    if (settings.woods) this.plant();

    const boxes = new Boxes();
    const buildings = this.farms.map((f) => f.group.map((g) => g.box));
    for (const b of buildings.flat()) boxes.add(b);
    for (const t of this.site.taken) boxes.add(box(t.x, t.y, t.yaw, t.width, t.depth, 0));
    const land = {
      network,
      groups: this.farms.map((f) => f.group.map((g) => g.lot)),
      dry: (x: number, y: number): boolean => this.grid.dry(x, y),
    };
    const homes = yards(land, 1, boxes, buildings);
    for (const { rect } of homes) boxes.add(rect);

    // Larger fields than asked for where the plots would else run out before the land does.
    const farmed = clamp(settings.farmed);
    const open = area * (settings.woods ? 1 - clamp(settings.wooded) : 1);
    const all = this.fields(Math.max(settings.fieldSize, Math.sqrt((open * farmed) / (0.6 * MOST))), boxes);
    if (all.length === 0) return nothing(this.why());
    // Where there are too many, the smallest go.
    all.sort((a, b) => b.box.width * b.box.depth - a.box.width * a.box.depth).splice(MOST - homes.length);
    // Land is left out in clumps: where a slow noise is low.
    const clumps = mix(seed, 400), wide = 3.5 * settings.fieldSize;
    const rank = new Map(all.map((f) => [f, noise(clumps, f.box.x / wide, f.box.y / wide) + 0.1 * unit(f.seed, 70)]));
    all.sort((a, b) => rank.get(b)! - rank.get(a)!);
    let left = farmed * open;
    let count = 0;
    while (count < all.length && left > 0) {
      const { width, depth } = all[count++]!.box;
      left -= width * depth;
    }
    const fields = all.slice(0, count);
    const crops: Field[] = [];
    for (const field of fields) if (unit(field.seed, 49) >= settings.pasture) crops.push(field);
    sow(crops, CROPS);
    // Pastures first, so that a side they share with a crop is theirs.
    fields.sort((a, b) => Number(b.kind === "meadow") - Number(a.kind === "meadow"));

    const solid = new Boxes();
    for (const b of buildings.flat()) solid.add(b);
    const fences = settings.borders !== "hedges", hedges = settings.borders !== "fences";
    const borders = enclose(land, settings.borders, solid, homes, fields, {
      whole: () => false,
      side: (f, i) => {
        if (unit(f.seed, 64 + i) >= settings.bordered) return null;
        const fence = fences && (!hedges || unit(f.seed, 80 + i) < (f.kind === "meadow" ? 0.75 : 0.2));
        return fence ? "fence" : "hedge";
      },
      step: 2,
    });
    const { nodes, streets } = network.plan();
    return {
      nodes,
      streets,
      lots: this.farms.flatMap((f) => f.group.map((g) => g.lot)),
      plots: [
        ...homes.map((h) => plotOf(h.rect, PLOTS[0], mix(h.seed, 3))),
        ...fields.map((f) => plotOf(f.box, f.kind, f.seed)),
      ],
      borders,
      clearing: [],
      problem: null,
    };
  }
}

export const farmland: Layout<FarmSettings> = (site, seed, settings, looks) => {
  const xs = site.outline.map((p) => p[0]), ys = site.outline.map((p) => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), low = Math.min(...ys), high = Math.max(...ys);
  const across = Math.max(right - left, high - low);
  if (site.outline.length < 3 || across < SMALLEST) return nothing("The outline is too small for farmland.");
  if (across > LARGEST) return nothing("The outline is too large: keep it within 3.5 km across.");
  if (crossesItself(site.outline)) return nothing("The outline crosses itself.");
  // Far fewer points do as well for fields, and every field is checked against them.
  const outline = thin([...site.outline, site.outline[0]!], 3, () => false).slice(0, -1);
  if (outline.length < 3) return nothing("The outline is too small for farmland.");
  const i0 = Math.floor(left / CELL) - MARGIN_CELLS, j0 = Math.floor(low / CELL) - MARGIN_CELLS;
  const grid = new Grid(i0, j0, Math.ceil(right / CELL) + MARGIN_CELLS - i0, Math.ceil(high / CELL) + MARGIN_CELLS - j0);
  return new Farmland(site, outline, grid, seed, settings, looks).make();
};
