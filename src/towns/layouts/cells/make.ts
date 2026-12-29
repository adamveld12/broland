/**
 * The cells layout, an old town: irregular closed blocks from a Voronoi
 * diagram, narrow streets along their sides, unbroken rows of houses along
 * each, a square with a church and inns, yards and gardens behind, and fields
 * around. See docs/design/towns-cells.md.
 */
import { PRESETS, totalWidth } from "../../../roads/profile.ts";
import { lotOf } from "../../land/farmstead.ts";
import {
  angleBetween, box, Boxes, clamp, crossesItself, distanceToSegment, inPolygon, meet, mix, overlap, radiusOf, thin, unit, type Box,
} from "../../land/geometry.ts";
import { CELL, Grid } from "../../land/grid.ts";
import { nothing } from "../../land/plan.ts";
import { CROPS, enclose, everywhere, patchwork, plotOf, sow, villageFencing, type Yard } from "../../land/plots.ts";
import { apart, areaOf, centroidOf, cut, holds, hull, inset, type Corner } from "../../land/polygon.ts";
import { clearOf, Network, type Node } from "../../land/streets.ts";
import { PLOTS, type BuildingKind, type Looks, type Lot, type Plan, type Plot, type PlotKind, type Point, type Site, type Street } from "../../types.ts";
import type { Layout } from "../layout.ts";
import type { CellSettings } from "./index.ts";

/** Least and most an outline may be across, metres. */
const SMALLEST = 100;
const LARGEST = 1300;
/** Corners nearer than this are made one, so no street is shorter. */
const SHORTEST = 8;
/** Least angle between two streets at a node, and the least that mending aims for at a corner of a block. */
const ARMS = (25 * Math.PI) / 180;
const SHARP = (35 * Math.PI) / 180;
/** A corner of a cell this near the edge of a road's roadway is moved onto the road. */
const SNAP = 7;
/** Metres between the points of a street's curve that the terrain keeps. */
const STEP = 30;
/** Most plots, and most of them strips of yard, which leaves the rest to gardens and fields. */
const MOST = 3000;
const YARDS = 1000;
/** Usual side of a field, about 80 m, as the patchwork's sizes. */
const FIELDS = { long: 112, short: 16, small: 4000 };
/** Room between a street's roadway and the line that the fronts stand on. */
const VERGE = 0.3;
/** A house in a row is at least this deep and this wide. */
const SHALLOW = 5;
const NARROW = 4.5;
/** Width of the strips of paving on the square. */
const STRIP = 4.5;
/** Usual width of the strips of yard in a block, and the most of them in one. */
const YARD_STRIP = 6;
const BLOCK_STRIPS = 10;
/** Most points of the clearing. */
const CLEARING_POINTS = 48;

const LANE = PRESETS["Cobbled lane"];
const MAIN = PRESETS["Cobbled street"];
/** Half the roadway of the wider kind of street, for which other buildings are kept clear. */
const WIDEST = totalWidth(MAIN) / 2;

interface Vertex {
  x: number;
  y: number;
  /** On a road, where it stays. */
  pinned: boolean;
}

/** A cell: its corners, counterclockwise, as indexes into the vertices. */
interface Cell {
  ring: number[];
  /** From its place on the grid, for everything about it that is random. */
  readonly seed: number;
}

/** A side between two corners, shared by the cells on both sides of it. */
interface Edge {
  readonly a: number;
  readonly b: number;
  readonly cells: Cell[];
  main: boolean;
  /** No street of its own: a road runs there, or it would leave a node too sharply. */
  gone: boolean;
}

/** What runs along a side of a block. */
interface Side {
  /** Half the width of the roadway. */
  readonly half: number;
  /** 2 for a main street, 1 for a lane, 0 for a road: rows are built in this order. */
  readonly rank: number;
  readonly square: boolean;
}

/** A polygon turned so that its longest side runs along the first axis, and what it spans across. */
interface Turned {
  readonly yaw: number;
  readonly points: readonly Point[];
  readonly low: number;
  readonly high: number;
}

function turn(poly: readonly Readonly<Pick<Vertex, "x" | "y">>[]): Turned {
  let yaw = 0, longest = 0;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > longest) {
      longest = length;
      yaw = Math.atan2(b.y - a.y, b.x - a.x);
    }
  });
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const points = poly.map((p): Point => [p.x * cos + p.y * sin, p.y * cos - p.x * sin]);
  const vs = points.map((p) => p[1]);
  return { yaw, points, low: Math.min(...vs), high: Math.max(...vs) };
}

/** Covers a polygon with `count` strips along its longest side, each as long as the polygon is at its middle. */
function strips({ yaw, points, low, high }: Turned, count: number, kind: PlotKind, seed: number, out: Plot[]): void {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const wide = (high - low) / count;
  for (let k = 0; k < count; k++) {
    const v = low + (k + 0.5) * wide;
    const us: number[] = [];
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]!;
      if (a[1] > v !== b[1] > v) us.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    });
    if (us.length < 2) continue;
    const u0 = Math.min(...us), u1 = Math.max(...us), u = (u0 + u1) / 2;
    out.push({ x: u * cos - v * sin, y: u * sin + v * cos, yaw, width: wide + 0.02, depth: u1 - u0, kind, seed: mix(seed, 20 + k) });
  }
}

/** The yards: the inside of each block up to the fronts, in strips, wider in a town too large for usual ones. */
function yardsOf(blocks: readonly { readonly inside: Turned; readonly seed: number }[]): Plot[] {
  let counts: number[], total: number;
  let wide = YARD_STRIP;
  do {
    counts = blocks.map(({ inside }) => Math.min(BLOCK_STRIPS, Math.ceil((inside.high - inside.low) / wide)));
    total = counts.reduce((sum, n) => sum + n, 0);
    wide *= 1.2;
  } while (total > YARDS && total > blocks.length);
  const out: Plot[] = [];
  blocks.forEach(({ inside, seed }, i) => strips(inside, counts[i]!, "yard", seed, out));
  return out;
}

/** A house in a row, with what behind it is placed from. */
interface House {
  readonly home: Box;
  readonly seed: number;
}

/** The corners of a box, counterclockwise. */
const cornersOf = (b: Box): Point[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): Point => {
  const across = (u! * b.width) / 2, ahead = (v! * b.depth) / 2;
  return [b.x + b.fx * ahead + b.fy * across, b.y + b.fy * ahead - b.fx * across];
});

/**
 * The Voronoi cells of jittered points on a grid fixed to the origin, every
 * other row shifted by half so that streets meet three at a time, relaxed so
 * much the more as the town is to be regular.
 */
function voronoi(seed: number, size: number, disorder: number, left: number, low: number, right: number, high: number): { points: Point[]; seed: number }[] {
  const i0 = Math.floor(left / size) - 5, j0 = Math.floor(low / size) - 5;
  const cols = Math.ceil(right / size) + 6 - i0, rows = Math.ceil(high / size) + 6 - j0;
  const jitter = 0.25 + 0.65 * clamp(disorder);
  let sites: Point[] = [];
  const seeds: number[] = [];
  for (let j = j0; j < j0 + rows; j++) {
    for (let i = i0; i < i0 + cols; i++) {
      const hash = mix(mix(mix(seed, 0x63656c6c), i), j);
      sites.push([(i + 0.5 * (j & 1) + jitter * (unit(hash, 1) - 0.5)) * size, (j + jitter * (unit(hash, 2) - 0.5)) * size]);
      seeds.push(hash);
    }
  }
  const cellOf = (i: number, j: number): Corner<null>[] => {
    const [x, y] = sites[j * cols + i]!;
    const r = 2.5 * size;
    let poly: Corner<null>[] = [
      { x: x - r, y: y - r, tag: null }, { x: x + r, y: y - r, tag: null }, { x: x + r, y: y + r, tag: null }, { x: x - r, y: y + r, tag: null },
    ];
    for (let l = Math.max(0, j - 3); l <= Math.min(rows - 1, j + 3); l++) {
      for (let k = Math.max(0, i - 3); k <= Math.min(cols - 1, i + 3); k++) {
        if (k === i && l === j) continue;
        const [ox, oy] = sites[l * cols + k]!;
        const nx = ox - x, ny = oy - y;
        poly = cut(poly, nx, ny, (nx * (x + ox) + ny * (y + oy)) / 2, null);
      }
    }
    return poly;
  };
  for (let pass = disorder > 0.5 ? 1 : 2; pass > 0; pass--) {
    sites = sites.map((site, n) => {
      const i = n % cols, j = (n - i) / cols;
      return i < 2 || j < 2 || i >= cols - 2 || j >= rows - 2 ? site : centroidOf(cellOf(i, j));
    });
  }
  const out: { points: Point[]; seed: number }[] = [];
  for (let j = 2; j < rows - 2; j++) {
    for (let i = 2; i < cols - 2; i++) {
      const [x, y] = sites[j * cols + i]!;
      if (x < left - size || x > right + size || y < low - size || y > high + size) continue;
      out.push({ points: cellOf(i, j).map((c): Point => [c.x, c.y]), seed: seeds[j * cols + i]! });
    }
  }
  return out;
}

/** The cells with their corners shared. */
function weld(found: readonly { points: Point[]; seed: number }[]): { vertices: Vertex[]; cells: Cell[] } {
  const vertices: Vertex[] = [];
  const filed = new Map<number, number[]>();
  const number = ([x, y]: Point): number => {
    const i = Math.floor(x), j = Math.floor(y);
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        const n = filed.get(a * 65536 + b)?.find((v) => Math.abs(vertices[v]!.x - x) < 0.1 && Math.abs(vertices[v]!.y - y) < 0.1);
        if (n !== undefined) return n;
      }
    }
    const n = vertices.push({ x, y, pinned: false }) - 1;
    const bucket = filed.get(i * 65536 + j);
    if (bucket) bucket.push(n);
    else filed.set(i * 65536 + j, [n]);
    return n;
  };
  const cells = found.map(({ points, seed }): Cell => ({ ring: points.map(number), seed }));
  return { vertices, cells };
}

/** Makes one of the corners at the ends of sides shorter than `SHORTEST`; whether there were any. */
function merge(vertices: readonly Vertex[], cells: readonly Cell[]): boolean {
  const parent = new Map<number, number>();
  const root = (v: number): number => {
    let r = v;
    while (parent.has(r)) r = parent.get(r)!;
    return r;
  };
  for (const { ring } of cells) {
    ring.forEach((v, i) => {
      const a = root(v), b = root(ring[(i + 1) % ring.length]!);
      if (a !== b && Math.hypot(vertices[a]!.x - vertices[b]!.x, vertices[a]!.y - vertices[b]!.y) < SHORTEST) parent.set(b, a);
    });
  }
  if (parent.size === 0) return false;
  const clusters = new Map<number, Vertex[]>();
  for (const v of parent.keys()) {
    const r = root(v);
    const members = clusters.get(r);
    if (members) members.push(vertices[v]!);
    else clusters.set(r, [vertices[r]!, vertices[v]!]);
  }
  for (const [r, members] of clusters) {
    const pinned = members.filter((v) => v.pinned);
    const of = pinned.length > 0 ? pinned.slice(0, 1) : members;
    const x = of.reduce((sum, v) => sum + v.x, 0) / of.length, y = of.reduce((sum, v) => sum + v.y, 0) / of.length;
    Object.assign(vertices[r]!, { x, y, pinned: pinned.length > 0 });
  }
  for (const cell of cells) {
    const ring = cell.ring.map(root);
    // A corner that follows itself, or a side there and back, goes.
    for (let i = 0; ring.length > 2 && i < ring.length;) {
      const next = (i + 1) % ring.length;
      if (ring[i] === ring[next] || ring[i] === ring[(i + 2) % ring.length]) {
        ring.splice(next, 1);
        i = 0;
      } else i++;
    }
    cell.ring = ring.length > 2 ? ring : [];
  }
  return true;
}

/** The inner angle of a cell at its corner `i`. */
function cornerAngle(vertices: readonly Vertex[], ring: readonly number[], i: number): number {
  const v = vertices[ring[i]!]!, a = vertices[ring[(i + 1) % ring.length]!]!, b = vertices[ring[(i + ring.length - 1) % ring.length]!]!;
  const angle = Math.atan2(b.y - v.y, b.x - v.x) - Math.atan2(a.y - v.y, a.x - v.x);
  return angle < 0 ? angle + 2 * Math.PI : angle;
}

/** Draws corners that are sharp or point inwards towards the middle of their neighbours; whether there were any. */
function mend(vertices: readonly Vertex[], cells: readonly Cell[]): boolean {
  const beside = new Map<number, Set<number>>();
  const bad = new Set<number>();
  for (const { ring } of cells) {
    ring.forEach((v, i) => {
      let set = beside.get(v);
      if (!set) beside.set(v, (set = new Set()));
      set.add(ring[(i + 1) % ring.length]!).add(ring[(i + ring.length - 1) % ring.length]!);
      const angle = cornerAngle(vertices, ring, i);
      if ((angle < SHARP || angle > Math.PI + 0.02) && !vertices[v]!.pinned) bad.add(v);
    });
  }
  for (const v of bad) {
    const around = [...beside.get(v)!];
    const x = around.reduce((sum, n) => sum + vertices[n]!.x, 0) / around.length;
    const y = around.reduce((sum, n) => sum + vertices[n]!.y, 0) / around.length;
    vertices[v]!.x += (x - vertices[v]!.x) / 2;
    vertices[v]!.y += (y - vertices[v]!.y) / 2;
  }
  return bad.size > 0;
}

/** The first and last point of a road within a convex cell, or null if it does not pass through. */
function chord(poly: readonly Corner<unknown>[], road: readonly Point[]): [Point, Point] | null {
  let first: Point | null = null, last: Point | null = null;
  for (let k = 0; k + 1 < road.length; k++) {
    const [ax, ay] = road[k]!, dx = road[k + 1]![0] - ax, dy = road[k + 1]![1] - ay;
    let from = 0, to = 1;
    for (let i = 0; i < poly.length && from <= to; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const nx = q.y - p.y, ny = p.x - q.x;
      const at = nx * (ax - p.x) + ny * (ay - p.y), along = nx * dx + ny * dy;
      if (along === 0) {
        if (at > 0) to = -1;
      } else if (along > 0) to = Math.min(to, -at / along);
      else from = Math.max(from, -at / along);
    }
    if (from > to) continue;
    first ??= [ax + dx * from, ay + dy * from];
    last = [ax + dx * to, ay + dy * to];
  }
  return first && last ? [first, last] : null;
}

class OldTown {
  private readonly network: Network;
  private readonly vertices: Vertex[] = [];
  /** The cells that are town. */
  private cells: Cell[] = [];
  private readonly edges = new Map<number, Edge>();
  /** Other towns' buildings. */
  private readonly taken = new Boxes();
  /** Whether a street keeps off them. */
  private readonly clear = clearOf(this.taken);
  private readonly lots: Lot[] = [];
  private readonly solid = new Boxes();
  private readonly paving: Plot[] = [];
  private readonly gardens: Plot[] = [];
  private readonly yards: Pick<Yard, "rect" | "home" | "farm" | "seed">[] = [];
  private square: Cell | null = null;
  private inns: number;
  /** The middle of the town's largest part, and how far the town reaches from it. */
  private middle: Point = [0, 0];
  private reach = 1;

  constructor(
    private readonly site: Site,
    private readonly outline: readonly Point[],
    private readonly grid: Grid,
    private readonly seed: number,
    private readonly settings: CellSettings,
    private readonly looks: Looks,
  ) {
    for (let c = 0; c < grid.size; c++) {
      grid.height[c] = site.height(grid.x(c), grid.y(c));
      grid.water[c] = site.water(grid.x(c), grid.y(c));
    }
    this.network = new Network(grid, site.roads);
    for (const t of site.taken) this.taken.add(box(t.x, t.y, t.yaw, t.width, t.depth, 0));
    this.inns = 1 + (mix(seed, 11) & 1);
  }

  private polygon(cell: Cell): Vertex[] {
    return cell.ring.map((v) => this.vertices[v]!);
  }

  private edge(a: number, b: number): Edge {
    return this.edges.get(Math.min(a, b) * 65536 + Math.max(a, b))!;
  }

  /** The cells of the whole area, welded, moved onto roads, merged and mended. */
  private divide(left: number, low: number, right: number, high: number): Cell[] {
    const { vertices, cells } = weld(voronoi(this.seed, this.settings.cellSize, this.settings.disorder, left, low, right, high));
    for (const v of vertices) {
      const near = this.network.nearest(v.x, v.y, 30);
      if (!near || near.d >= near.line.half + SNAP) continue;
      const q = near.line.at(near.s);
      Object.assign(v, { x: q.x, y: q.y, pinned: true });
    }
    this.vertices.push(...vertices);
    for (let round = 0; round < 10; round++) {
      const merged = merge(vertices, cells);
      if (!mend(vertices, cells) && !merged) break;
    }
    merge(vertices, cells);
    return cells.filter(({ ring }) => ring.length > 2 && ring.every((_, i) => {
      const angle = cornerAngle(vertices, ring, i);
      return angle > ARMS && angle < Math.PI + 0.06;
    }));
  }

  /** Whether the way from a to b is dry all along, sampled closely enough that no stream slips between. */
  private dryAlong(ax: number, ay: number, bx: number, by: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
    for (let k = 0; k <= steps; k++) {
      if (!this.grid.dry(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps)) return false;
    }
    return true;
  }

  /** Whether a road that was there runs along the side from a to b, so that it gets no street. */
  private roadAlong(a: Vertex, b: Vertex): boolean {
    return [a, b, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }].every((p) => this.network.nearby(p.x, p.y, 5));
  }

  /**
   * Whether a cell can be built on: inside the outline by `ring` metres, not too
   * steep, dry, and with no building that was there in the way of its streets.
   */
  private fit(cell: Cell, ring: number): boolean {
    const { grid, outline, settings } = this;
    const poly = this.polygon(cell);
    const [x, y] = centroidOf(poly);
    if (!inPolygon(outline, x, y) || this.depthAt(x, y) < ring) return false;
    if (2 * poly.filter((v) => inPolygon(outline, v.x, v.y)).length <= poly.length) return false;
    let lowest = Infinity, highest = -Infinity, across = 1;
    for (let i = 0; i < poly.length; i++) {
      const v = poly[i]!, w = poly[(i + 1) % poly.length]!;
      const px = (v.x + x) / 2, py = (v.y + y) / 2;
      if (grid.at(v.x, v.y) < 0 || !this.dryAlong(v.x, v.y, w.x, w.y) || !grid.dry(px, py)) return false;
      if (!this.roadAlong(v, w) && !this.clear(v.x, v.y, w.x, w.y, WIDEST)) return false;
      const h = grid.sample(grid.height, v.x, v.y);
      lowest = Math.min(lowest, h);
      highest = Math.max(highest, h);
      for (const u of poly) across = Math.max(across, Math.hypot(u.x - v.x, u.y - v.y));
    }
    return grid.dry(x, y) && !((highest - lowest) / across > settings.steepest) && !(grid.slope(x, y) > settings.steepest);
  }

  /** Metres from a point to the outline. */
  private depthAt(x: number, y: number): number {
    const { outline } = this;
    let least = Infinity;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
      least = Math.min(least, distanceToSegment(x, y, a[0], a[1], b[0], b[1]));
    }
    return least;
  }

  /** The cells that are town: all that can be built on, but for a ring left for fields. */
  private choose(all: readonly Cell[]): Cell[] {
    let ring = 0;
    if (this.settings.fields > 0) {
      let deepest = 0;
      for (const cell of all) {
        const [x, y] = centroidOf(this.polygon(cell));
        if (inPolygon(this.outline, x, y)) deepest = Math.max(deepest, this.depthAt(x, y));
      }
      ring = 0.3 * deepest;
    }
    return all.filter((cell) => this.fit(cell, ring));
  }

  /** The sides of the town's cells, each once; those that a road runs along get no street. */
  private join(): void {
    const { vertices, network } = this;
    for (const cell of this.cells) {
      cell.ring.forEach((v, i) => {
        const w = cell.ring[(i + 1) % cell.ring.length]!;
        const key = Math.min(v, w) * 65536 + Math.max(v, w);
        const edge = this.edges.get(key);
        if (edge) edge.cells.push(cell);
        else this.edges.set(key, { a: Math.min(v, w), b: Math.max(v, w), cells: [cell], main: false, gone: false });
      });
    }
    for (const edge of this.edges.values()) {
      const a = vertices[edge.a]!, b = vertices[edge.b]!;
      const along = this.roadAlong(a, b);
      const sharp = [[a, b], [b, a]].some(([from, to]) => {
        if (!from!.pinned) return false;
        const near = network.nearest(from!.x, from!.y, 1);
        if (!near) return false;
        const { tx, ty } = near.line.at(near.s);
        const angle = angleBetween(Math.atan2(to!.y - from!.y, to!.x - from!.x), Math.atan2(ty, tx));
        return Math.min(angle, Math.PI - angle) < ARMS;
      });
      edge.gone = along || sharp;
    }
  }

  /** The largest set of cells that share sides. */
  private largest(): Set<Cell> {
    const beside = new Map<Cell, Cell[]>();
    for (const { cells } of this.edges.values()) {
      for (const cell of cells) {
        const list = beside.get(cell) ?? [];
        beside.set(cell, list);
        for (const other of cells) if (other !== cell) list.push(other);
      }
    }
    let best = new Set<Cell>();
    const seen = new Set<Cell>();
    for (const start of this.cells) {
      if (seen.has(start)) continue;
      const part = new Set([start]);
      for (const cell of part) {
        seen.add(cell);
        for (const other of beside.get(cell)!) part.add(other);
      }
      if (part.size > best.size) best = part;
    }
    return best;
  }

  /** The square is the cell nearest the middle that has room for the church, which stands on it. */
  private market(part: ReadonlySet<Cell>): void {
    const { network, settings, seed } = this;
    const from = (cell: Cell): number => {
      const [x, y] = centroidOf(this.polygon(cell));
      return Math.hypot(x - this.middle[0], y - this.middle[1]);
    };
    const roomy = (cell: Cell): number => Number(areaOf(this.polygon(cell)) < 0.6 * settings.cellSize ** 2);
    for (const cell of [...part].sort((a, b) => roomy(a) - roomy(b) || from(a) - from(b))) {
      const poly = this.polygon(cell).map((v) => ({ x: v.x, y: v.y, tag: null }));
      if (this.site.roads.some((road) => chord(poly, road.points))) continue;
      const free = inset(poly, () => MAIN.laneWidth + 1);
      if (free.length < 3) continue;
      const sides = free.map((a, i) => ({ a, b: free[(i + 1) % free.length]! }))
        .sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y));
      for (const [width, depth] of [[16, 38], [14, 33], [12, 28]] as const) {
        for (const { a, b } of sides) {
          const length = Math.hypot(b.x - a.x, b.y - a.y);
          const nx = -(b.y - a.y) / length, ny = (b.x - a.x) / length;
          for (const t of [0.5, 0.35, 0.65]) {
            // Its back to a side of the square, its front into it.
            const church = box(
              a.x + (b.x - a.x) * t + (nx * depth) / 2, a.y + (b.y - a.y) * t + (ny * depth) / 2, Math.atan2(ny, nx), width, depth, 0,
            );
            if (!cornersOf(church).every(([x, y]) => holds(free, x, y, 0.1)) || this.spoken(church) || network.touches(church, 1)) continue;
            this.square = cell;
            this.stand(church, "church", mix(seed, 12));
            this.pave(cell);
            return;
          }
        }
      }
    }
  }

  private spoken(b: Box): boolean {
    const r = radiusOf(b) + 1;
    return this.taken.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, 1));
  }

  private stand(b: Box, kind: BuildingKind, hash: number, storeys?: number): void {
    const made = lotOf(this.looks, b, kind, hash).lot;
    this.lots.push(storeys === undefined ? made : { ...made, storeys });
    this.solid.add(b);
  }

  /** Strips of paving over the whole cell, so that it reaches under the streets around. */
  private pave(cell: Cell): void {
    const square = turn(this.polygon(cell));
    strips(square, Math.ceil((square.high - square.low) / STRIP), "cobbles", cell.seed, this.paving);
  }

  /** The streets: main ones from the square to gates where roads enter or on far sides of the town, lanes elsewhere. */
  private lead(part: ReadonlySet<Cell>): { nodes: Point[]; streets: Street[] } {
    const { vertices, settings, seed, outline } = this;
    const beside = new Map<number, Edge[]>();
    const rim = new Set<number>();
    for (const edge of this.edges.values()) {
      for (const v of [edge.a, edge.b]) {
        const list = beside.get(v);
        if (list) list.push(edge);
        else beside.set(v, [edge]);
      }
      if (edge.cells.length === 1 && part.has(edge.cells[0]!)) rim.add(edge.a).add(edge.b);
    }

    // The shortest ways along sides from the square, or from the corner nearest the middle.
    const cost = new Map<number, number>(), back = new Map<number, Edge>();
    const off = (v: number): number => Math.hypot(vertices[v]!.x - this.middle[0], vertices[v]!.y - this.middle[1]);
    const starts = this.square?.ring ?? [[...beside.keys()].filter((v) => beside.get(v)!.some((e) => part.has(e.cells[0]!))).sort((a, b) => off(a) - off(b))[0]!];
    for (const v of starts) cost.set(v, 0);
    const open = new Set(starts);
    while (open.size > 0) {
      let v = -1;
      for (const o of open) if (v < 0 || cost.get(o)! < cost.get(v)!) v = o;
      open.delete(v);
      for (const edge of beside.get(v)!) {
        const w = edge.a === v ? edge.b : edge.a;
        const total = cost.get(v)! + Math.hypot(vertices[w]!.x - vertices[v]!.x, vertices[w]!.y - vertices[v]!.y);
        if (total >= (cost.get(w) ?? Infinity)) continue;
        cost.set(w, total);
        back.set(w, edge);
        open.add(w);
      }
    }

    const entries: Point[] = [];
    for (const road of this.site.roads) {
      for (let k = 0; k + 1 < road.points.length; k++) {
        const a = road.points[k]!, b = road.points[k + 1]!;
        const out = !inPolygon(outline, a[0], a[1]);
        if (out === !inPolygon(outline, b[0], b[1])) continue;
        const at = out ? b : a;
        if (entries.every((e) => Math.hypot(e[0] - at[0], e[1] - at[1]) > 40)) entries.push(at);
      }
    }
    const want = settings.gates > 0 ? settings.gates : entries.length > 0 ? Math.min(entries.length, 6) : 2 + (mix(seed, 9) % 3);
    const free = [...rim].filter((v) => cost.has(v));
    const gates: { v: number; entry: Point | null }[] = [];
    const spacing = (v: number): number =>
      gates.reduce((least, g) => Math.min(least, Math.hypot(vertices[g.v]!.x - vertices[v]!.x, vertices[g.v]!.y - vertices[v]!.y)), Infinity);
    for (const entry of entries.slice(0, want)) {
      let best = -1, least = Infinity;
      for (const v of free) {
        const d = Math.hypot(vertices[v]!.x - entry[0], vertices[v]!.y - entry[1]);
        if (d < least && spacing(v) > 0) {
          best = v;
          least = d;
        }
      }
      if (best >= 0) gates.push({ v: best, entry });
    }
    const turn = 2 * Math.PI * unit(seed, 10);
    const facing = (v: number): number => (vertices[v]!.x - this.middle[0]) * Math.cos(turn) + (vertices[v]!.y - this.middle[1]) * Math.sin(turn);
    while (gates.length < want) {
      let best = -1, most = -Infinity;
      for (const v of free) {
        const d = gates.length === 0 ? facing(v) : spacing(v);
        if (d > most) {
          best = v;
          most = d;
        }
      }
      if (best < 0 || (gates.length > 0 && most < settings.cellSize)) break;
      gates.push({ v: best, entry: null });
    }
    for (const { v } of gates) {
      for (let w = v, edge = back.get(w); edge; edge = back.get(w)) {
        edge.main = true;
        w = edge.a === w ? edge.b : edge.a;
      }
    }
    // Streets that would leave a node too sharply: a lane gives way.
    for (const [v, list] of beside) {
      const angle = (e: Edge): number => {
        const w = vertices[e.a === v ? e.b : e.a]!;
        return Math.atan2(w.y - vertices[v]!.y, w.x - vertices[v]!.x);
      };
      list.forEach((e, i) => {
        for (const o of list.slice(i + 1)) {
          if (!e.gone && !o.gone && angleBetween(angle(e), angle(o)) < ARMS && !(e.main && o.main)) (e.main ? o : e).gone = true;
        }
      });
    }
    return this.streets(gates, beside);
  }

  /** The streets of the sides, and the main ones on from the gates; all go into the network too. */
  private streets(
    gates: readonly { v: number; entry: Point | null }[],
    beside: ReadonlyMap<number, readonly Edge[]>,
  ): { nodes: Point[]; streets: Street[] } {
    const { vertices, outline, network } = this;
    const nodes: Point[] = [], streets: Street[] = [];
    const numbers = new Map<number, { n: number; node: Node }>();
    const nodeAt = (x: number, y: number): { n: number; node: Node } => ({ n: nodes.push([x, y]) - 1, node: network.node(x, y) });
    const number = (v: number): { n: number; node: Node } => {
      let found = numbers.get(v);
      if (!found) numbers.set(v, (found = nodeAt(vertices[v]!.x, vertices[v]!.y)));
      return found;
    };
    const lay = (from: { n: number; node: Node }, to: { n: number; node: Node }, main: boolean): void => {
      const a = from.node, dx = (to.node.x - a.x) / 3, dy = (to.node.y - a.y) / 3;
      const controls: Point[] = [[a.x + dx, a.y + dy], [a.x + 2 * dx, a.y + 2 * dy]];
      const profile = main ? MAIN : LANE;
      network.add([a.x, a.y, ...controls[0]!, ...controls[1]!, to.node.x, to.node.y], a, to.node, profile);
      streets.push({ from: from.n, to: to.n, controls, profile, step: STEP, ...(main ? {} : { minor: true }) });
    };

    // Where the main streets go on to, before the town's own streets are in the network.
    const onwards = gates.map(({ v, entry }) => {
      const { x, y } = vertices[v]!;
      const road = entry && network.nearest(x, y, 600);
      if (road) {
        const q = road.line.at(road.s);
        return road.d < 1 ? null : { v, angle: Math.atan2(q.y - y, q.x - x), length: road.d };
      }
      return { v, angle: Math.atan2(y - this.middle[1], x - this.middle[0]), length: 0 };
    });
    for (const edge of this.edges.values()) if (!edge.gone) lay(number(edge.a), number(edge.b), edge.main);

    for (const on of onwards) {
      if (!on) continue;
      const { v } = on;
      const { x, y } = vertices[v]!;
      const arms = beside.get(v)!.filter((e) => !e.gone).map((e) => {
        const w = vertices[e.a === v ? e.b : e.a]!;
        return Math.atan2(w.y - y, w.x - x);
      });
      for (const offset of on.length > 0 ? [0] : [0, 0.26, -0.26, 0.52, -0.52, 0.8, -0.8]) {
        const angle = on.angle + offset, cos = Math.cos(angle), sin = Math.sin(angle);
        if (arms.some((arm) => angleBetween(angle, arm) < SHARP)) continue;
        // To the road, or as far as the outline.
        let length = on.length;
        if (length === 0) while (length < 400 && inPolygon(outline, x + cos * (length + 4), y + sin * (length + 4))) length += 4;
        if (length < SHORTEST) continue;
        const tx = x + cos * length, ty = y + sin * length;
        let clear = this.dryAlong(x, y, tx, ty) && this.clear(x, y, tx, ty, WIDEST);
        for (let d = 4; clear && d < length; d += 4) {
          const px = x + cos * d, py = y + sin * d;
          clear = !this.cells.some((cell) => holds(this.polygon(cell), px, py, -0.5));
        }
        for (const e of this.edges.values()) {
          if (!clear) break;
          if (e.gone || e.a === v || e.b === v) continue;
          const a = vertices[e.a]!, b = vertices[e.b]!;
          clear = meet(x, y, tx, ty, a.x, a.y, b.x, b.y) < 0;
        }
        if (!clear) continue;
        lay(number(v), nodeAt(tx, ty), true);
        break;
      }
    }
    return { nodes, streets };
  }

  /** The blocks of a cell, in two where a road runs through it, shrunk to where the fronts stand. */
  private blocks(cell: Cell): Corner<Side>[][] {
    let blocks: Corner<Side>[][] = [cell.ring.map((v, i) => {
      const edge = this.edge(v, cell.ring[(i + 1) % cell.ring.length]!);
      const profile = edge.main ? MAIN : LANE;
      const tag: Side = {
        half: totalWidth(profile) / 2,
        rank: edge.gone ? 0 : edge.main ? 2 : 1,
        square: this.square !== null && edge.cells.includes(this.square),
      };
      return { x: this.vertices[v]!.x, y: this.vertices[v]!.y, tag };
    })];
    const whole = blocks[0]!;
    for (const road of this.site.roads) {
      const through = chord(whole, road.points);
      if (!through) continue;
      const [[ax, ay], [bx, by]] = through;
      const length = Math.hypot(bx - ax, by - ay);
      if (length < SHORTEST) continue;
      const nx = (ay - by) / length, ny = (bx - ax) / length, at = nx * ax + ny * ay;
      const tag: Side = { half: road.width / 2, rank: 0, square: false };
      blocks = blocks.flatMap((b) => [cut(b, nx, ny, at, tag), cut(b, -nx, -ny, -at, tag)]).filter((b) => b.length > 2);
    }
    return blocks.map((b) => inset(b, (side) => side.half + VERGE)).filter((b) => b.length > 2 && areaOf(b) > 60);
  }

  /** A row along each side of a block, the more important streets first, so that their houses take the corners. */
  private rows(inner: readonly Corner<Side>[], hash: number): House[] {
    const { network, grid, settings, looks, seed } = this;
    const houses: House[] = [];
    const standing: Box[] = [];
    const perimeter = inner.reduce((sum, a, i) => {
      const b = inner[(i + 1) % inner.length]!;
      return sum + Math.hypot(b.x - a.x, b.y - a.y);
    }, 0);
    // Less deep in small blocks.
    const deep = Math.max(6, Math.min(9, (1.4 * areaOf(inner)) / perimeter));
    const fits = (b: Box): boolean =>
      cornersOf(b).every(([x, y]) => holds(inner, x, y, 0.35))
      && !standing.some((o) => overlap(b, o, -0.3))
      && !network.touches(b, 0.2)
      && grid.dry(b.x, b.y)
      && !this.spoken(b);

    const sides = inner.map((a, i) => {
      const b = inner[(i + 1) % inner.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return { a, ux: (b.x - a.x) / length, uy: (b.y - a.y) / length, length, i };
    }).filter((s) => s.length >= NARROW)
      .sort((p, q) => Number(q.a.tag.square) - Number(p.a.tag.square) || q.a.tag.rank - p.a.tag.rank || q.length - p.length);

    for (const { a, ux, uy, length, i } of sides) {
      // Inwards is to the left of the side.
      const yaw = Math.atan2(-ux, uy);
      const at = (s: number, width: number, depth: number): Box => {
        const along = s + width / 2;
        return box(a.x + ux * along - uy * (depth / 2), a.y + uy * along + ux * (depth / 2), yaw, width, depth, 0);
      };
      /** As deep as there is room for. */
      const shaped = (s: number, width: number, depth: number, least: number): Box | null => {
        for (let d = depth; ; d = Math.max(least, d - 1)) {
          const b = at(s, width, d);
          if (fits(b)) return b;
          if (d <= least) return null;
        }
      };
      const add = (b: Box, kind: BuildingKind, hash: number, storeys: number): void => {
        standing.push(b);
        this.stand(b, kind, hash, storeys);
        if (kind === "row") houses.push({ home: b, seed: hash });
      };

      // Between the rows that are there already, or the corners of the block.
      let s0 = 0, s1 = length - NARROW;
      while (s0 <= s1 && !fits(at(s0, NARROW, SHALLOW))) s0 += 0.25;
      while (s1 >= s0 && !fits(at(s1, NARROW, SHALLOW))) s1 -= 0.25;
      if (s0 > s1) continue;
      s1 += NARROW;

      const fill = (from: number, to: number, part: number): void => {
        const span = to - from;
        if (span < NARROW) return;
        const factors = Array.from({ length: Math.max(1, Math.round(span / settings.plotWidth)) },
          (_, k) => 0.75 + 0.25 * (mix(mix(mix(hash, i), part), k) % 3));
        const sum = factors.reduce((x, y) => x + y, 0);
        let s = from;
        factors.forEach((factor, k) => {
          const h = mix(mix(mix(mix(hash, i), part), k), seed);
          const width = (span * factor) / sum;
          const x = a.x + ux * (s + width / 2), y = a.y + uy * (s + width / 2);
          const far = clamp(Math.hypot(x - this.middle[0], y - this.middle[1]) / this.reach);
          const filled = a.tag.square ? 1 : settings.filledMiddle + (settings.filledEdge - settings.filledMiddle) * far;
          if (unit(h, 1) < filled) {
            // The few centimetres close the wall between neighbours.
            const b = shaped(s, width + 0.04, deep + 3 * unit(h, 2), SHALLOW);
            if (b) {
              const { storeysFrom: low, storeysTo: high } = looks;
              const level = low + (high - low) * (0.85 - 0.6 * far) + 1.8 * (unit(h, 3) - 0.5) + Number(a.tag.square);
              add(b, "row", h, Math.max(low, Math.min(high, Math.round(level))));
            }
          }
          s += width;
        });
      };

      if (a.tag.square && this.inns > 0 && s1 - s0 >= 12) {
        const h = mix(mix(hash, i), 77);
        let width = 12 + 4 * unit(h, 1), from = s0 + (s1 - s0 - width) / 2;
        if (from - s0 < NARROW) {
          from = s0;
          width = Math.min(16, s1 - s0);
        }
        const inn = shaped(from, width, 12 + 2 * unit(h, 2), 10);
        if (inn) {
          this.inns--;
          add(inn, "inn", h, 3 + (mix(h, 3) & 1));
          fill(s0, from, 0);
          fill(from + width, s1, 1);
          continue;
        }
      }
      fill(s0, s1, 0);
    }
    this.behind(inner, houses, standing);
    return houses;
  }

  /** Back buildings at the far end of some plots, and gardens behind a share of the houses. */
  private behind(inner: readonly Corner<Side>[], houses: readonly House[], standing: Box[]): void {
    const { network, grid, settings } = this;
    const fits = (b: Box, gap: number, others: readonly Box[]): boolean =>
      cornersOf(b).every(([x, y]) => holds(inner, x, y, 0))
      && !others.some((o) => overlap(b, o, gap))
      && !network.touches(b, 0.3)
      && grid.dry(b.x, b.y)
      && !this.spoken(b);
    /** A box behind a house, `back` metres from its rear wall and `aside` from its middle. */
    const rear = (home: Box, back: number, aside: number, width: number, depth: number): Box => {
      const t = home.depth / 2 + back + depth / 2;
      return box(home.x - home.fx * t - home.fy * aside, home.y - home.fy * t + home.fx * aside, home.yaw, width, depth, 0);
    };
    for (const { home, seed } of houses) {
      if (unit(seed, 4) >= 0.3) continue;
      const width = 4 + 2 * unit(seed, 5), depth = 5 + 4 * unit(seed, 6);
      const aside = (unit(seed, 7) - 0.5) * Math.max(0, home.width - width);
      for (const back of [10, 6, 3]) {
        const b = rear(home, back, aside, width, depth);
        if (!fits(b, 0.3, standing)) continue;
        standing.push(b);
        const hash = mix(seed, 8);
        this.stand(b, "back", hash, Math.min(this.looks.storeysTo, 1 + (hash & 1)));
        break;
      }
    }
    const planted: Box[] = [];
    for (const { home, seed } of houses) {
      if (unit(seed, 9) >= settings.gardens) continue;
      for (const depth of [14, 11, 8, 5]) {
        const rect = rear(home, 0.15, 0, home.width - 0.2, depth);
        if (!fits(rect, -0.02, standing) || planted.some((o) => overlap(rect, o, -0.02))) continue;
        planted.push(rect);
        this.gardens.push(plotOf(rect, unit(seed, 10) < 0.7 ? PLOTS[1] : PLOTS[0], mix(seed, 11)));
        if (unit(seed, 12) < 0.4) this.yards.push({ rect, home, farm: false, seed: mix(seed, 13) });
        break;
      }
    }
  }

  make(): Plan {
    const { settings, seed, outline, grid, network } = this;
    const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
    this.cells = this.choose(this.divide(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)));
    if (this.cells.length < 3) return nothing("The outline holds fewer than three blocks. Try a larger outline or smaller cells.");
    this.join();
    const part = this.largest();
    let x = 0, y = 0, area = 0;
    for (const cell of part) {
      const poly = this.polygon(cell);
      const [cx, cy] = centroidOf(poly), a = areaOf(poly);
      x += cx * a;
      y += cy * a;
      area += a;
    }
    this.middle = [x / area, y / area];
    for (const cell of this.cells) {
      const [cx, cy] = centroidOf(this.polygon(cell));
      this.reach = Math.max(this.reach, Math.hypot(cx - this.middle[0], cy - this.middle[1]) + settings.cellSize / 2);
    }
    if (settings.square) this.market(part);
    const { nodes, streets } = this.lead(part);

    // The blocks on the square first, so that the inns stand there.
    const beside = (cell: Cell): number =>
      Number(cell.ring.some((v, i) => this.square !== null && this.edge(v, cell.ring[(i + 1) % cell.ring.length]!).cells.includes(this.square)));
    const blocks: { inside: Turned; seed: number }[] = [];
    for (const cell of [...this.cells].sort((a, b) => beside(b) - beside(a))) {
      if (cell === this.square) continue;
      this.blocks(cell).forEach((inner, k) => {
        const seed = mix(cell.seed, k);
        this.rows(inner, seed);
        blocks.push({ inside: turn(inner), seed });
      });
    }

    // Gardens lie over the yards, as later plots do over earlier ones.
    const plots = [...this.paving, ...yardsOf(blocks), ...this.gardens].slice(0, MOST);
    const dry = (px: number, py: number): boolean => grid.dry(px, py);
    const land = { outline, network, dry, slope: (px: number, py: number): number => grid.slope(px, py) };
    const town = this.cells.map((cell) => {
      const poly = this.polygon(cell).map((v): Point => [v.x, v.y]);
      const [cx, cy] = centroidOf(this.polygon(cell));
      return { poly, x: cx, y: cy, r: Math.max(...poly.map((p) => Math.hypot(p[0] - cx, p[1] - cy))) };
    });
    const offTown = (b: Box): boolean => {
      const r = radiusOf(b) + 4;
      let corners: Point[] | null = null;
      return town.every((c) => Math.hypot(b.x - c.x, b.y - c.y) > r + c.r || apart((corners ??= cornersOf(b)), c.poly, 3))
        && everywhere(b, 12, (px, py) => grid.at(px, py) >= 0);
    };
    const taken = new Boxes();
    for (const t of this.site.taken) taken.add(box(t.x, t.y, t.yaw, t.width, t.depth, 0));
    const fields = settings.fields > 0
      ? patchwork(land, seed, taken, settings.fields, FIELDS, offTown).slice(0, MOST - plots.length)
      : [];
    sow(fields, CROPS);
    for (const f of fields) plots.push(plotOf(f.box, f.kind, f.seed));
    const borders = enclose(land, settings.borders, this.solid, this.yards, fields, villageFencing(settings.borders));

    const round = hull(town.flatMap((c) => c.poly));
    let clearing = round;
    for (let tolerance = 2; clearing.length > CLEARING_POINTS; tolerance *= 1.5) {
      clearing = thin([...round, round[0]!], tolerance, () => false).slice(0, -1);
    }
    return { nodes, streets, lots: this.lots, plots, borders, clearing, problem: null };
  }
}

export const cells: Layout<CellSettings> = (site, seed, settings, looks) => {
  const xs = site.outline.map((p) => p[0]), ys = site.outline.map((p) => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), low = Math.min(...ys), high = Math.max(...ys);
  const across = Math.max(right - left, high - low);
  if (site.outline.length < 3 || across < SMALLEST) return nothing("The outline is too small for a town.");
  if (across > LARGEST) return nothing("The outline is too large: keep it within 1.3 km across.");
  if (crossesItself(site.outline)) return nothing("The outline crosses itself.");
  const outline = thin([...site.outline, site.outline[0]!], 3, () => false).slice(0, -1);
  if (outline.length < 3) return nothing("The outline is too small for a town.");
  // Cells at the edge reach past the outline.
  const margin = Math.ceil(settings.cellSize / CELL) + 3;
  const i0 = Math.floor(left / CELL) - margin, j0 = Math.floor(low / CELL) - margin;
  const grid = new Grid(i0, j0, Math.ceil(right / CELL) + margin - i0, Math.ceil(high / CELL) + margin - j0);
  return new OldTown(site, outline, grid, seed, settings, looks).make();
};
