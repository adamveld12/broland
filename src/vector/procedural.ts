/**
 * Rivers and lakes of one basin: a square of a cube face whose water never
 * leaves it, so that a basin depends on the body and its address alone.
 * Water is routed over a grid of terrain samples by priority flood.
 */
import type { Body } from "../bodies/body.ts";
import { layRoads } from "../cities/roads.ts";
import { anyoneCouldLive, settle } from "../cities/settle.ts";
import type { City, Town } from "../cities/sites.ts";
import { pave } from "../cities/suburbs.ts";
import { FACE_AXIS, FACE_U, FACE_V, type Vec3 } from "../contracts.ts";
import { hash, noise } from "../planet/noise.ts";
import { BIOMES, biomeAt, climateAt, HOME, HOME_NEAR, type Biome } from "../planet/biomes.ts";
import { CpuHeightField } from "../planet/terrain.ts";
import { buildArea, insideArea, Network, unit, type AreaRecord, type CurveRecord, type NodeRecord } from "./network.ts";

/** Basins per cube face side: about 50 km each. */
export const BASINS = 256;
/** Terrain samples per basin side. */
const GRID = 128;
/** A channel starts once this much land drains through it, m². */
const SOURCE_AREA = 3e6;
/** Only streams with higher ground than this upstream are rivers: they start in hills. */
const HILL_HEIGHT = 80;
const LAKE_MAX_DEPTH = 25;
/**
 * A lake's shore stays at least the margin inside its basin, and usually
 * further by bays and headlands, so that it is not ruled along the border; one
 * that would not is drawn in from the band beyond that, metres.
 */
const BORDER_MARGIN = 20;
const BORDER_BAND = 200;
/** How far outside its shore a lake's cut is measured, metres. */
const SHORE_REACH = 150;
/** How water behaves in a place: what it takes to start a river, keep a lake or swallow a river. */
interface Rules {
  /** Land that must drain through a point to start a river, in multiples of SOURCE_AREA. */
  readonly source: number;
  /** Share of the hollows that hold a lake, and the depth and samples one needs for that. */
  readonly lakes: number;
  readonly depth: number;
  readonly cells: number;
  /** Rivers end in a hollow deeper than this; shallower rims are cut through. */
  readonly sink: number;
}

/**
 * Lakes crowd the land that ice has left rough and the wet lowlands, long ones
 * lie in mountain valleys, and dry land has next to none. Deserts have the dry
 * washes of src/planet's landforms and hardly any streams.
 */
const BIOME_RULES: Record<Biome, Rules> = {
  rainforest: { source: 0.6, lakes: 0.3, depth: 10, cells: 8, sink: 110 },
  savanna: { source: 2.5, lakes: 0.02, depth: 8, cells: 10, sink: 70 },
  desert: { source: 80, lakes: 0.01, depth: 10, cells: 8, sink: 50 },
  shrubland: { source: 3, lakes: 0.05, depth: 8, cells: 8, sink: 38 },
  steppe: { source: 4, lakes: 0.02, depth: 8, cells: 8, sink: 60 },
  temperateForest: { source: 1, lakes: 0.35, depth: 5, cells: 5, sink: 70 },
  wetland: { source: 0.8, lakes: 0.95, depth: 0.5, cells: 3, sink: 40 },
  borealForest: { source: 1, lakes: 0.85, depth: 1.5, cells: 3, sink: 48 },
  tundra: { source: 1.3, lakes: 0.5, depth: 2, cells: 3, sink: 48 },
  alpine: { source: 0.35, lakes: 0.35, depth: 6, cells: 5, sink: 70 },
};
/** A sink also needs this many samples of hollow, or it is noise between them. */
const SINK_CELLS = 30;
/** Least width of the graded side of a road, metres. */
const ROAD_BANK = 6;
/** Feature ids per basin. */
const IDS = 8192;

/** The basin that made a procedural feature. */
export function basinOf(id: number): number {
  return Math.floor(id / IDS);
}

export interface Basin {
  readonly key: number;
  readonly nodes: NodeRecord[];
  readonly curves: CurveRecord[];
  readonly areas: AreaRecord[];
  readonly cities: readonly City[];
}

/** The footprint of a procedural river before `slope` widens it. */
export function basinFootprint(width: number): number {
  return width + 2 * Math.min(50, Math.max(9, 0.6 * width));
}

export function basinKey(face: number, x: number, y: number): number {
  return (face * BASINS + y) * BASINS + x;
}

/** Closed Catmull-Rom spline through the points, as an area outline. */
function closedSpline(p: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n];
    out.push(
      b,
      unit(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, b[2] + (c[2] - a[2]) / 6),
      unit(c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[2] - (d[2] - b[2]) / 6),
    );
  }
  return out;
}

/** Control points between the first and last of `p`, which stay the nodes. */
function openSpline(p: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  const n = p.length;
  for (let i = 0; i + 1 < n; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(n - 1, i + 2)];
    if (i > 0) out.push(b);
    out.push(
      unit(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, b[2] + (c[2] - a[2]) / 6),
      unit(c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[2] - (d[2] - b[2]) / 6),
    );
  }
  return out;
}

/** Whether the drawn line of a closed outline crosses itself. */
function crossesItself(radius: number, outline: Vec3[]): boolean {
  const { m, e1, e2 } = buildArea(radius, { id: 0, outline, island: false, bankWidth: 0 }, 0);
  const n = m.length / 3;
  const u = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    u[i] = m[3 * i] * e1[0] + m[3 * i + 1] * e1[1] + m[3 * i + 2] * e1[2];
    v[i] = m[3 * i] * e2[0] + m[3 * i + 1] * e2[1] + m[3 * i + 2] * e2[2];
  }
  const side = (a: number, b: number, c: number): number => (u[b] - u[a]) * (v[c] - v[a]) - (v[b] - v[a]) * (u[c] - u[a]);
  for (let a = 0; a < n; a++) {
    const b = (a + 1) % n;
    const left = Math.min(u[a], u[b]), right = Math.max(u[a], u[b]);
    // The last segment is the first one's neighbour.
    for (let c = a + 2; c < (a === 0 ? n - 1 : n); c++) {
      const d = (c + 1) % n;
      if ((u[c] < left && u[d] < left) || (u[c] > right && u[d] > right)) continue;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** Longest closed contour of `value` = 0, in grid coordinates (marching squares). */
function contour(value: (i: number, j: number) => number, i0: number, i1: number, j0: number, j1: number): [number, number][] {
  const points = new Map<number, [number, number]>();
  const links = new Map<number, number[]>();
  // A crossing is identified by its grid edge: twice the lower corner, plus the direction.
  const crossing = (i: number, j: number, up: number): number => {
    const id = ((j + 1) * (GRID + 2) + i + 1) * 2 + up;
    if (!points.has(id)) {
      const a = value(i, j), t = a / (a - value(i + 1 - up, j + up));
      points.set(id, up ? [i, j + t] : [i + t, j]);
    }
    return id;
  };
  for (let j = j0 - 1; j <= j1; j++) {
    for (let i = i0 - 1; i <= i1; i++) {
      const code = +(value(i, j) < 0) | (+(value(i + 1, j) < 0) << 1) | (+(value(i + 1, j + 1) < 0) << 2) | (+(value(i, j + 1) < 0) << 3);
      if (code === 0 || code === 15) continue;
      const edges: number[] = [];
      if (((code ^ (code >> 1)) & 1) !== 0) edges.push(crossing(i, j, 0));
      if ((((code >> 1) ^ (code >> 2)) & 1) !== 0) edges.push(crossing(i + 1, j, 1));
      if ((((code >> 2) ^ (code >> 3)) & 1) !== 0) edges.push(crossing(i, j + 1, 0));
      if ((((code >> 3) ^ code) & 1) !== 0) edges.push(crossing(i, j, 1));
      for (let k = 0; k + 1 < edges.length; k += 2) {
        const a = edges[k], b = edges[k + 1];
        (links.get(a) ?? links.set(a, []).get(a)!).push(b);
        (links.get(b) ?? links.set(b, []).get(b)!).push(a);
      }
    }
  }
  let best: [number, number][] = [];
  const seen = new Set<number>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let at: number | undefined = start;
    while (at !== undefined) {
      seen.add(at);
      loop.push(points.get(at)!);
      at = links.get(at)!.find((next) => !seen.has(next));
    }
    if (loop.length > best.length) best = loop;
  }
  return best;
}

/** The cities of a basin as `generateBasin` places them, without the rest of what it makes, for a survey of the planet. */
export function citiesOfBasin(body: Body, face: number, bx: number, by: number): readonly Town[] {
  let towns: readonly Town[] = [];
  generateBasin(body, face, bx, by, (found) => { towns = found; });
  return towns;
}

/**
 * With "waters" there are no roads. A function is told where the cities stand, and
 * nothing else is made.
 */
export function generateBasin(body: Body, face: number, bx: number, by: number, wanted: "all" | "waters" | ((towns: readonly Town[]) => void) = "all"): Basin {
  const survey = typeof wanted === "function";
  const field = new CpuHeightField(body);
  const key = basinKey(face, bx, by);
  const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
  const cellSize = 2 / BASINS / GRID;
  const u0 = -1 + (bx * 2) / BASINS, v0 = -1 + (by * 2) / BASINS;
  const at = (i: number, j: number): Vec3 => {
    const u = u0 + (i + 0.5) * cellSize, v = v0 + (j + 0.5) * cellSize;
    return unit(axis[0] + u * fu[0] + v * fv[0], axis[1] + u * fu[1] + v * fv[1], axis[2] + u * fu[2] + v * fv[2]);
  };
  const random = (a: number, b: number): number => hash(a, b, key, body.seed ^ 0x71ba) / 4294967296;

  const count = GRID * GRID;
  const position: Vec3[] = new Array(count);
  for (let c = 0; c < count; c++) {
    position[c] = at((c % GRID) + 0.6 * (random(c, 1) - 0.5), Math.floor(c / GRID) + 0.6 * (random(c, 2) - 0.5));
  }
  if (survey && !anyoneCouldLive(body, key, GRID, position, (c) => field.heightAt(position[c]))) return { key, nodes: [], curves: [], areas: [], cities: [] };
  // Basins that reach near the start keep the rules and the ground they were
  // first routed by, so that the rivers there stay as they are.
  const home = position.some((p) => Math.hypot(p[0] - HOME[0], p[1] - HOME[1], p[2] - HOME[2]) * body.radius < HOME_NEAR);
  const height = new Float64Array(count);
  let sea = 0;
  for (let c = 0; c < count; c++) {
    height[c] = home ? field.baseHeightAt(position[c]) : field.heightAt(position[c]);
    if (height[c] < 0) sea++;
  }
  const empty: Basin = { key, nodes: [], curves: [], areas: [], cities: [] };
  if (sea === count) return empty;

  let low = 0;
  for (let c = 1; c < count; c++) if (height[c] < height[low]) low = c;

  const rules: Rules[] = new Array(count);
  const weights = new Float32Array(BIOMES.length);
  for (let c = 0; c < count; c++) {
    if (home) {
      const t = Math.max(0, Math.min(1, (climateAt(body.radius, position[c], height[c]).moisture - 0.35) / 0.35));
      const wet = t * t * (3 - 2 * t);
      rules[c] = { source: 1 + 5 * (1 - wet), lakes: 0.6 * wet ** 2, depth: 3, cells: 4, sink: 30 };
      continue;
    }
    biomeAt(body.radius, position[c], height[c], 0, weights);
    const mixed = { source: 0, lakes: 0, depth: 0, cells: 0, sink: 0 };
    BIOMES.forEach((biome, b) => {
      const r = BIOME_RULES[biome];
      mixed.source += weights[b] * r.source;
      mixed.lakes += weights[b] * r.lakes;
      mixed.depth += weights[b] * r.depth;
      mixed.cells += weights[b] * r.cells;
      mixed.sink += weights[b] * r.sink;
    });
    rules[c] = mixed;
  }

  // Priority flood from the sea, or from the lowest point of a landlocked basin.
  const fill = new Float64Array(count);
  const rank = new Int32Array(count);
  const order = new Int32Array(count);
  const queued = new Uint8Array(count);
  const heap: number[] = [];
  const push = (c: number): void => {
    queued[c] = 1;
    let i = heap.length;
    heap.push(c);
    while (i > 0 && fill[heap[(i - 1) >> 1]] > fill[c]) {
      heap[i] = heap[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    heap[i] = c;
  };
  const pop = (): number => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && fill[heap[child + 1]] < fill[heap[child]]) child++;
        if (fill[heap[child]] >= fill[last]) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    return top;
  };
  const neighbours = (c: number, visit: (n: number, distance: number) => void): void => {
    const i = c % GRID, j = (c - i) / GRID;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if ((di || dj) && i + di >= 0 && i + di < GRID && j + dj >= 0 && j + dj < GRID) visit(c + dj * GRID + di, Math.hypot(di, dj));
      }
    }
  };
  const down = new Int32Array(count);
  const sinks = new Set<number>(sea > 0 ? [] : [low]);
  const drain = (): void => {
    fill.set(height);
    rank.fill(-1);
    queued.fill(0);
    down.fill(-1);
    for (let c = 0; c < count; c++) if (height[c] < 0) push(c);
    for (const c of sinks) push(c);
    let done = 0;
    while (heap.length > 0) {
      const c = pop();
      rank[c] = done;
      order[done++] = c;
      let steepest = 0;
      if (height[c] >= 0 && !sinks.has(c)) {
        neighbours(c, (n, distance) => {
          const slope = (fill[c] - fill[n]) / distance;
          if (rank[n] >= 0 && (down[c] < 0 || slope > steepest)) { down[c] = n; steepest = slope; }
        });
      }
      neighbours(c, (n) => {
        if (queued[n]) return;
        fill[n] = Math.max(height[n], fill[c] + 1e-4);
        push(n);
      });
    }
  };
  // Deep hollows would need gorges to drain, so they become sinks and the rest is routed again.
  for (let pass = 0; pass < 4; pass++) {
    drain();
    const seen = new Uint8Array(count);
    const before = sinks.size;
    for (let start = 0; start < count; start++) {
      if (seen[start] || fill[start] - height[start] <= rules[start].sink) continue;
      let bottom = start;
      const cells = [start];
      seen[start] = 1;
      for (let k = 0; k < cells.length; k++) {
        if (height[cells[k]] < height[bottom]) bottom = cells[k];
        neighbours(cells[k], (n) => {
          if (!seen[n] && fill[n] - height[n] > 0.01) { seen[n] = 1; cells.push(n); }
        });
      }
      if (height[bottom] >= 0 && (home || cells.length >= SINK_CELLS)) sinks.add(bottom);
    }
    if (sinks.size === before) break;
    if (pass === 3) drain();
  }

  const area = ((body.radius * cellSize) / Math.hypot(1, u0 + 1 / BASINS, v0 + 1 / BASINS) ** 1.5) ** 2;
  const drained = new Float64Array(count).fill(area);
  const top = Float64Array.from(height);
  for (let k = count - 1; k >= 0; k--) {
    const c = order[k], d = down[c];
    if (d < 0) continue;
    drained[d] += drained[c];
    top[d] = Math.max(top[d], top[c]);
  }

  const river = new Uint8Array(count);
  const hills = home ? HILL_HEIGHT : HILL_HEIGHT / 2;
  for (let k = count - 1; k >= 0; k--) {
    const c = order[k], d = down[c];
    if (drained[c] >= SOURCE_AREA * rules[c].source && top[c] >= hills && height[c] >= 0) river[c] = 1;
    // Once begun, a river runs on into drier land.
    if (river[c] && d >= 0 && height[d] >= 0) river[d] = 1;
  }

  // Lakes are where rivers end, and in some hollows, by the climate.
  const lake = new Int32Array(count).fill(-1);
  const lakeLevels: number[] = [];
  const lakeCells: number[][] = [];
  const hollow = new Uint8Array(count);
  const flood = (start: number, member: (c: number) => boolean): number[] => {
    const cells = [start];
    hollow[start] = 1;
    for (let k = 0; k < cells.length; k++) {
      neighbours(cells[k], (n) => {
        if (!hollow[n] && member(n)) { hollow[n] = 1; cells.push(n); }
      });
    }
    return cells;
  };
  const addLake = (bottom: number, spill: number, member: (c: number) => boolean): void => {
    const level = Math.min(spill, height[bottom] + LAKE_MAX_DEPTH);
    const wet = new Set<number>([bottom]);
    for (const c of wet) neighbours(c, (n) => { if (height[n] < level && member(n)) wet.add(n); });
    if (wet.size < (sinks.has(bottom) ? 4 : rules[bottom].cells)) {
      // Rivers that end here still need water to end in.
      if (!sinks.has(bottom)) return;
      neighbours(bottom, (n) => { if (height[n] >= 0) wet.add(n); });
    }
    for (const c of wet) lake[c] = lakeLevels.length;
    lakeLevels.push(level);
    lakeCells.push([...wet]);
  };
  const deep = (c: number): boolean => fill[c] - height[c] > rules[c].depth && height[c] >= 0;
  for (const c of sinks) {
    const wet = Math.min(1, Math.sqrt(rules[c].lakes / 0.6));
    if (river[c] || random(c, 9) < 0.5 * wet) addLake(c, height[c] + 2 + 6 * wet, (n) => height[n] >= 0);
  }
  for (let c = 0; c < count; c++) {
    if (hollow[c] || !deep(c)) continue;
    const cells = flood(c, deep);
    const bottom = cells.reduce((a, b) => (height[b] < height[a] ? b : a));
    const spill = fill[bottom];
    if (random(bottom, 9) < rules[bottom].lakes) addLake(bottom, spill, (n) => deep(n));
  }

  const upstream = new Uint8Array(count);
  for (let c = 0; c < count; c++) if (river[c] && down[c] >= 0) upstream[down[c]]++;

  let serial = 0;
  const id = (): number => key * IDS + serial++;
  const nodes = new Map<number, NodeRecord>();
  const network = new Network(body, (p) => field.heightAt(p));
  // A river that ends in a lake goes on until it is inside the drawn shore.
  const reach = (cell: number): Vec3 => {
    const shore = shores.get(lake[cell]);
    const from = position[cell];
    if (!shore) return from;
    const inside = (p: Vec3): boolean => insideArea(shore, p[0] * body.radius, p[1] * body.radius, p[2] * body.radius);
    if (inside(from)) return from;
    let to = position[lakeCells[lake[cell]].reduce((a, b) => (height[b] < height[a] ? b : a))];
    if (!inside(to)) to = unit(shore.bounds[0], shore.bounds[1], shore.bounds[2]);
    for (let t = 0.05; t < 1; t += 0.05) {
      const p = unit(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t);
      // One step past the shore.
      if (inside(p)) return unit(p[0] + (to[0] - from[0]) * 0.05, p[1] + (to[1] - from[1]) * 0.05, p[2] + (to[2] - from[2]) * 0.05);
    }
    return to;
  };
  const node = (cell: number): number => {
    let n = nodes.get(cell);
    if (!n) {
      n = { id: id(), position: reach(cell), z: NaN, natural: NaN };
      nodes.set(cell, n);
      network.nodes.set(n.id, n);
    }
    return n.id;
  };

  // Basins set their levels on their own, so no lake may reach into the next.
  // One that would is squeezed back in, each face coordinate by itself and in
  // order, which folds nothing and keeps the bays along that stretch of shore.
  const faceUV = (p: Vec3): [number, number] => {
    const dot = (a: readonly number[]): number => p[0] * a[0] + p[1] * a[1] + p[2] * a[2];
    return [dot(fu) / dot(axis), dot(fv) / dot(axis)];
  };
  /**
   * `edge` numbers the lower of the two borders across this coordinate, `along`
   * is the other one, and `rough` scales the bays to the size of the lake.
   */
  const squeeze = (x: number, from: number, edge: number, along: number, rough: number): number => {
    const to = from + 2 / BASINS;
    const low = x - from < to - x;
    const d = (low ? x - from : to - x) * body.radius;
    const s = along * body.radius, side = 7.3 * (edge + (low ? 0 : 1));
    const margin = BORDER_MARGIN + rough * (700 * Math.abs(noise(s / 700, side, 0.5, 41)) + 220 * Math.abs(noise(s / 200, side, 0.5, 42)));
    const inward = (d >= margin + BORDER_BAND ? d : margin + BORDER_BAND * Math.exp((d - margin) / BORDER_BAND - 1)) / body.radius;
    return low ? from + inward : to - inward;
  };
  const keptIn = (outline: Vec3[], rough: number): Vec3[] => {
    const inside = outline.every((p) => {
      const [u, v] = faceUV(p);
      return Math.min(u - u0, v - v0, u0 + 2 / BASINS - u, v0 + 2 / BASINS - v) >= BORDER_MARGIN / body.radius;
    });
    return inside ? outline : outline.map((p) => {
      const [x, y] = faceUV(p);
      const u = squeeze(x, u0, 0, y, rough), v = squeeze(y, v0, 2, u, rough);
      return unit(axis[0] + u * fu[0] + v * fv[0], axis[1] + u * fu[1] + v * fv[1], axis[2] + u * fu[2] + v * fv[2]);
    });
  };

  const areas: AreaRecord[] = [];
  /** The area of each lake, by index into `lakeCells`. */
  const shores = new Map<number, AreaRecord>();
  const addArea = (outline: Vec3[], island: boolean, bankWidth: number, level: number): void => {
    const record = buildArea(body.radius, { id: id(), outline, island, bankWidth }, level);
    areas.push(record);
    network.areas.set(record.area.id, record);
  };
  for (let k = 0; k < lakeCells.length; k++) {
    let i0 = GRID, i1 = 0, j0 = GRID, j1 = 0;
    for (const c of lakeCells[k]) {
      const i = c % GRID, j = (c - i) / GRID;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    }
    const level = lakeLevels[k];
    const loop = contour((i, j) => {
      if (i < 0 || j < 0 || i >= GRID || j >= GRID) return 4;
      const c = j * GRID + i;
      return lake[c] === k ? Math.min(height[c] - level, -0.5) : Math.max(height[c] - level, 1);
    }, i0, i1, j0, j1);
    if (loop.length < 4) continue;
    const stride = Math.max(1, Math.floor(loop.length / 96));
    let ring: [number, number][] = [];
    for (let i = 0; i < loop.length; i += stride) ring.push(loop[i]);
    // The contour follows the sample grid: round it off, then roughen it at a finer scale.
    while (ring.length < 48) {
      ring = ring.flatMap((p, i) => {
        const q = ring[(i + 1) % ring.length];
        return [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as [number, number]];
      });
    }
    for (let pass = 0; pass < 4; pass++) {
      ring = ring.map((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length], c = ring[(i + 1) % ring.length];
        return [(a[0] + 2 * p[0] + c[0]) / 4, (a[1] + 2 * p[1] + c[1]) / 4];
      });
    }
    // A lake of a few samples has no shape of its own, only the grid's: make it
    // rounder, then give it bays and headlands a good part of its size.
    const ci = ring.reduce((sum, p) => sum + p[0], 0) / ring.length, cj = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const radius = ring.reduce((sum, p) => sum + Math.hypot(p[0] - ci, p[1] - cj), 0) / ring.length;
    const round = Math.max(0, Math.min(1, 1 - (lakeCells[k].length - 9) / 40));
    const shaped = (rounding: number): [number, number][] => ring.map(([i, j]) => {
      const r = Math.hypot(i - ci, j - cj) || 1;
      const x = (1.6 * (i - ci)) / r, y = (1.6 * (j - cj)) / r;
      const to = (r + (radius - r) * rounding) * (1 + Math.min(0.3, 1.2 / radius) * (noise(x, y, k + 0.5, 5) + 0.5 * noise(2.3 * x, 2.3 * y, k + 0.5, 6)));
      return [ci + ((i - ci) * to) / r, cj + ((j - cj) * to) / r];
    });
    const placed = (points: [number, number][], rough: boolean): Vec3[] => points.map(([i, j]) => {
      let p = at(i, j);
      if (rough) {
        const s = 1 / body.radius;
        const x = p[0] / s, y = p[1] / s, z = p[2] / s;
        // Two octaves, 250 and 90 m, a fifth of a sample at most.
        const shift = (seedOf: number): number => 55 * noise(x / 250, y / 250, z / 250, seedOf) + 20 * noise(x / 90, y / 90, z / 90, seedOf + 1);
        p = unit(p[0] + shift(11) * s, p[1] + shift(23) * s, p[2] + shift(37) * s);
      }
      return p;
    });
    let shore = placed(shaped(round), true);
    // Near the start the lakes stay as they were first drawn.
    if (!home) {
      // Small lakes would be pressed into ribbons by bays as deep as a big one's.
      const rough = Math.min(1, radius / 6);
      shore = keptIn(shore, rough);
      // Rounding an irregular shape, or roughening a narrow one, can fold it
      // over: then take less of each, down to the traced shape itself.
      for (const [share, shifted] of [[0.5, true], [0.25, true], [0, true], [0, false], [null, false]] as const) {
        if (!crossesItself(body.radius, closedSpline(shore))) break;
        shore = keptIn(placed(share === null ? ring : shaped(round * share), shifted), rough);
      }
    }
    if (survey) {
      addArea(closedSpline(shore), false, 30, 0);
      shores.set(k, areas[areas.length - 1]);
      continue;
    }
    // Low enough that the land around holds it without a dam, with banks wide
    // enough that the descent to the water stays gentle.
    const rim = shore.map((p) => field.heightAt(p)).sort((a, b) => a - b);
    const surface = Math.max(0, Math.min(level, rim[rim.length >> 2] + 1));
    // The land a little way out tells how deep the lake has to be let into it.
    const middle = unit(...([0, 1, 2].map((c) => shore.reduce((sum, p) => sum + p[c], 0)) as [number, number, number]));
    const around = shore.map((p) => {
      const out = unit(p[0] - middle[0], p[1] - middle[1], p[2] - middle[2]);
      const s = SHORE_REACH / body.radius;
      return field.heightAt(unit(p[0] + s * out[0], p[1] + s * out[1], p[2] + s * out[2]));
    }).sort((a, b) => a - b);
    addArea(closedSpline(shore), false, Math.max(30, Math.min(300, 4 * (around[Math.floor(0.9 * around.length)] - surface))), surface);
    shores.set(k, areas[areas.length - 1]);
  }

  // Chains of river cells between sources, junctions, lakes and the sea, upstream first.
  const starts: [number, number][] = [];
  for (let k = count - 1; k >= 0; k--) {
    const c = order[k], d = down[c];
    if (!river[c] || d < 0) continue;
    if (lake[c] < 0 ? upstream[c] !== 1 : lake[d] !== lake[c]) starts.push([c, d]);
  }
  for (const [start, first] of starts) {
    const chain = [start, first];
    let c = first;
    while (river[c] && lake[c] < 0 && upstream[c] === 1 && down[c] >= 0) {
      c = down[c];
      chain.push(c);
    }
    // Reach past the shore, which the outline's smoothing moves, into a lake.
    for (let more = 0; more < 2 && lake[c] >= 0 && down[c] >= 0 && lake[down[c]] === lake[c]; more++) {
      c = down[c];
      chain.push(c);
    }
    const wetArea = drained[chain[(chain.length - 1) >> 1]];
    const width = Math.min(220, 2 + 3 * Math.sqrt(wetArea / 1e6));
    const path: Vec3[] = [reach(start)];
    for (let i = 1; i < chain.length; i++) {
      const a = position[chain[i - 1]], b = position[chain[i]];
      // A bend between samples, to either side.
      const bend = 0.45 * (random(chain[i - 1], 3) - 0.5);
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, z = (a[2] + b[2]) / 2;
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      path.push(unit(x + bend * (y * dz - z * dy), y + bend * (z * dx - x * dz), z + bend * (x * dy - y * dx)), i === chain.length - 1 ? reach(chain[i]) : b);
    }
    const course = { id: id(), kind: "river", from: node(start), to: node(c), controls: openSpline(path), width, footprintWidth: basinFootprint(width) } as const;
    if (survey) {
      network.put(network.outline(course));
      continue;
    }
    network.put(network.build(course));

    // A few wide reaches split around an island.
    if (width >= 35 && random(start, 4) < 0.5 && path.length >= 5) {
      const i = path.length >> 1;
      const a = path[i - 1], p = path[i], b = path[i + 1];
      const along = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const across = unit(p[1] * along[2] - p[2] * along[1], p[2] * along[0] - p[0] * along[2], p[0] * along[1] - p[1] * along[0]);
      const half = Math.min((1.5 * width) / body.radius, 0.3 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
      const wide = (0.14 * width) / body.radius;
      const outline = Array.from({ length: 8 }, (_, k) => {
        const s = Math.cos((k * Math.PI) / 4) * half, t = Math.sin((k * Math.PI) / 4) * wide;
        return unit(p[0] + s * along[0] + t * across[0], p[1] + s * along[1] + t * across[1], p[2] + s * along[2] + t * across[2]);
      });
      addArea(closedSpline(outline), true, Math.max(8, 0.2 * width), 0);
    }
  }

  const spacing = Math.sqrt(area);
  const settled = (): Town[] => settle({ body, key, field, position, height, side: GRID, spacing, rivers: network.curves.values() });
  if (survey) {
    wanted(settled());
    return empty;
  }
  network.solve(network.curves.keys());
  for (const curve of network.curves.keys()) network.slope(curve);
  // The solver has levelled the lakes that rivers cross.
  const levelled = areas.map(({ area: { id, island } }) => {
    const a = network.areas.get(id)!;
    return island ? { ...a, z: network.areaLevel(a.area) } : a;
  });
  const cities = pave(settled(), { radius: body.radius, position, height, side: GRID, rivers: network.curves.values(), areas: levelled });
  if (wanted === "waters") return { key, nodes: [...nodes.values()], curves: [...network.curves.values()], areas: levelled, cities };
  const { places, borders, stretches } = layRoads({ body, field, face, x: bx, y: by, position, height, side: GRID, spacing, rivers: network.curves.values(), areas, cities });
  const ends = new Map<number, NodeRecord>();
  for (const [place, p] of places) {
    const n = { id: id(), position: p, z: NaN, natural: NaN, border: borders.has(place) };
    ends.set(place, n);
    network.nodes.set(n.id, n);
  }
  const roads = stretches.map(({ from, to, controls, profile, width }) => {
    const record = network.build({ id: id(), kind: "road", from: ends.get(from)!.id, to: ends.get(to)!.id, controls, width, footprintWidth: width + 2 * ROAD_BANK, profile });
    network.put(record);
    return record.curve.id;
  });
  network.solve(roads);
  return { key, nodes: [...nodes.values(), ...ends.values()], curves: [...network.curves.values()], areas: levelled, cities };
}
