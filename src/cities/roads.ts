/**
 * The roads of a river basin: from its cities to each other and to the places
 * where roads cross its border, over the ground that is cheapest to build on.
 * Both sides find the same crossing from the ground along the border alone, so
 * that basins stay independent. Routing is Dijkstra's over the basin's samples;
 * roads already laid cost nothing, which makes later ones branch off them.
 */
import type { Body } from "../bodies/body.ts";
import { FACE_AXIS, FACE_U, FACE_V, type Vec3 } from "../contracts.ts";
import { addScaled, cross, dot, normalize } from "../nav/math.ts";
import { climateAt, HOME, HOME_NEAR } from "../planet/biomes.ts";
import { hash } from "../planet/noise.ts";
import type { CpuHeightField } from "../planet/terrain.ts";
import { PRESETS, totalWidth, type RoadProfile } from "../roads/profile.ts";
import { insideArea, type AreaRecord, type CurveRecord } from "../vector/network.ts";
import { groundAt } from "./bend.ts";
import { BLOCK } from "./layout.ts";
import { SITE_LEVEL, chord, type City } from "./sites.ts";
import { reachAt } from "./suburbs.ts";

const CELLS = 2 ** SITE_LEVEL;
/** Places looked at along a border, and how far each side of it, metres. */
const LOOKS = 48;
const BESIDE = 150;
/** Share of the borders with fit ground that a road crosses. */
const CROSSED = 0.85;
/** Roads keep this far from the land about the start, metres: it stays as it was. */
const HOME_CLEAR = HOME_NEAR + 80_000;
/** Metres above the sea of a crossing, and °C of the yearly mean there. */
const LOWEST = 4;
const HIGHEST = 1400;
const COLDEST = -2;
const HOTTEST = 30;
/** The gradient that doubles what a road costs a metre. */
const STEEP = 0.045;
/** What a metre of bridge costs more, and a cell beside a lake or the sea, in metres of road. */
const BRIDGE = 12;
const ABUTMENTS = 400;
const SHORE = 0.6;
const LAKE = 25;
/** Costlier than this, in metres of road, nobody builds. */
const DEAREST = 250_000;
/** What another avenue of a city that has one costs, as a share, so that roads leave it by several. */
const AGAIN = 0.35;
/** Share of the way to the end of the suburbs that avenues go, metres between looks at their ground, and the steepest that they climb there. */
const AVENUES = 0.8;
const STRIDE = 50;
const STEEPEST = 0.08;
/** What a metre of road through a suburb costs more: better along its avenues. */
const THROUGH = 1;
/** Cities under this radius have a gravel road, if no other goes their way. */
const VILLAGE = 450;

/** From the poorest to the best. */
const CLASSES: readonly RoadProfile[] = [PRESETS["Gravel road"], PRESETS["Two-lane"]];
/** A city's own stretch: the painted width of its streets. */
const AVENUE: RoadProfile = { ...PRESETS["Two-lane"], laneWidth: 5, rails: "none", lamps: true };

/** What generateBasin knows of a basin once its rivers lie and its cities stand. */
export interface Country {
  readonly body: Body;
  readonly field: CpuHeightField;
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly position: readonly Vec3[];
  readonly height: Float64Array;
  readonly side: number;
  readonly spacing: number;
  readonly rivers: Iterable<CurveRecord>;
  readonly areas: Iterable<AreaRecord>;
  readonly cities: readonly City[];
}

/** A piece of road between two places; `controls` as in `VectorCurve`. */
interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly controls: Vec3[];
  readonly profile: RoadProfile;
  readonly width: number;
}

export interface Roads {
  /** Where stretches end, by the numbers they give. */
  readonly places: ReadonlyMap<number, Vec3>;
  /** Those of them on the border, where the road goes on in the next basin. */
  readonly borders: ReadonlySet<number>;
  readonly stretches: readonly Stretch[];
}

interface Crossing {
  readonly at: Vec3;
  /** Square to the border, a unit vector, into the basin. */
  readonly inward: Vec3;
}

/** The place where a road crosses the border from (u, v) to (u2, v2) of a face, or null. */
function crossing({ body, field, face }: Country, u: number, v: number, u2: number, v2: number, middle: Vec3): Crossing | null {
  const R = body.radius;
  const at = (s: number): Vec3 => {
    const a = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const x = u + (u2 - u) * s, y = v + (v2 - v) * s;
    return normalize([a[0] + x * fu[0] + y * fv[0], a[1] + x * fu[1] + y * fv[1], a[2] + x * fu[2] + y * fv[2]]);
  };
  const centre = at(0.5);
  if (chord(centre, HOME) * R < HOME_CLEAR) return null;
  // The same number from either side, whichever way round the face counts.
  const key = centre.map((c) => Math.round(c * 1e6));
  if (hash(key[0], key[1], key[2], body.seed ^ 0x50ad) / 4294967296 > CROSSED) return null;
  const a = at(0), b = at(1);
  const step = chord(a, b) / LOOKS;
  let best: Crossing | null = null, least = Infinity;
  for (let k = 3; k < LOOKS - 3; k++) {
    const p = at((k + 0.5) / LOOKS);
    const h = field.heightAt(p);
    if (h < LOWEST || h > HIGHEST) continue;
    const { temperature } = climateAt(R, p, h);
    if (temperature < COLDEST || temperature > HOTTEST) continue;
    const along = normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const out = normalize(cross(p, along));
    const reach = BESIDE / R;
    const one = field.heightAt(normalize(addScaled(p, out, reach))), two = field.heightAt(normalize(addScaled(p, out, -reach)));
    const before = field.heightAt(normalize(addScaled(p, along, reach))), after = field.heightAt(normalize(addScaled(p, along, -reach)));
    if (Math.min(one, two) < LOWEST) continue;
    const grade = Math.max(Math.abs(one - h), Math.abs(two - h), 0.5 * Math.abs(before - after)) / BESIDE;
    // Level ground first, then low, and rather away from the corners.
    const cost = (grade / STEEP) ** 2 + h / 400 + Math.abs(k + 0.5 - LOOKS / 2) * step * R * 2e-5;
    if (cost >= least) continue;
    least = cost;
    best = { at: p, inward: dot(out, middle) - dot(out, p) * dot(p, middle) > 0 ? [out[0], out[1], out[2]] : [-out[0], -out[1], -out[2]] };
  }
  // Too steep for a road to be laid through.
  return least < 12 ? best : null;
}

/** The roads of a basin; none if there is nothing to join. */
export function layRoads(country: Country): Roads {
  const { body, field, x, y, position, height, side, spacing, rivers, areas, cities } = country;
  const R = body.radius, count = position.length;
  const none: Roads = { places: new Map(), borders: new Set(), stretches: [] };
  const u = -1 + (2 * x) / CELLS, v = -1 + (2 * y) / CELLS, w = 2 / CELLS;
  const middle = position[(side >> 1) * side + (side >> 1)];
  const crossings = [[u, v, u, v + w], [u + w, v, u + w, v + w], [u, v, u + w, v], [u, v + w, u + w, v + w]]
    .map(([a, b, c, d]) => crossing(country, a, b, c, d, middle)).filter((c) => c !== null);
  if (crossings.length + cities.length < 2) return none;

  // What it costs to enter a cell, in metres of road; and the cells that are closed.
  const toll = new Float64Array(count);
  const closed = new Uint8Array(count);
  const metres = (a: Vec3, b: Vec3): number => chord(a, b) * R;
  const nearest = (p: Vec3): number => {
    let best = 0, least = Infinity;
    for (let c = 0; c < count; c++) {
      const q = position[c], d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d < least) { least = d; best = c; }
    }
    return best;
  };
  const neighbours = (c: number, visit: (n: number, diagonal: boolean) => void): void => {
    const i = c % side, j = (c - i) / side;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if ((di || dj) && i + di >= 0 && i + di < side && j + dj >= 0 && j + dj < side) visit(c + dj * side + di, di !== 0 && dj !== 0);
    }
  };
  for (let c = 0; c < count; c++) {
    if (height[c] < 1.5) { closed[c] = 1; continue; }
    neighbours(c, (n) => { if (height[n] < 0) toll[c] = SHORE * spacing; });
  }
  for (const { curve, m } of rivers) {
    if (curve.kind !== "river" || curve.width < 4) continue;
    // Points of a river are at most 32 m apart, and its cells far wider.
    let last = -1;
    const cost = ABUTMENTS + BRIDGE * curve.width;
    for (let k = 0; k < m.length; k += 3 * Math.max(1, Math.floor(spacing / 60))) {
      const q: Vec3 = [m[k] / R, m[k + 1] / R, m[k + 2] / R];
      const c = last < 0 ? nearest(q) : closest(q, last);
      if (c !== last) toll[c] = Math.max(toll[c], cost);
      last = c;
    }
  }
  /** As `nearest`, from a cell that is no more than a few off. */
  function closest(q: Vec3, from: number): number {
    let at = from, least = metres(position[from], q);
    for (let moved = true; moved;) {
      moved = false;
      neighbours(at, (n) => {
        const d = metres(position[n], q);
        if (d < least) { least = d; at = n; moved = true; }
      });
    }
    return at;
  }
  for (const a of areas) {
    if (a.area.island) continue;
    const [bx, by, bz, br] = a.bounds;
    for (let c = 0; c < count; c++) {
      const p = position[c], px = p[0] * R, py = p[1] * R, pz = p[2] * R;
      if (Math.hypot(px - bx, py - by, pz - bz) < br + spacing && insideArea(a, px, py, pz)) toll[c] = Math.max(toll[c], LAKE * spacing);
    }
  }

  // Roads go round a city, but for its own avenues.
  const crowded = new Uint8Array(count);
  for (const { centre, radius, outer } of cities) for (let c = 0; c < count; c++) {
    const d = metres(position[c], centre);
    if (d < 1.05 * radius + 0.2 * spacing) closed[c] = 1;
    else if (d < 0.7 * outer) crowded[c] = 1;
  }

  /**
   * Places are the cells and, past them, the ends of roads: cities' middles,
   * the gates where avenues leave them, and crossings.
   */
  const places = new Map<number, Vec3>();
  /** The way a road runs at a place, either way along it. */
  const headings = new Map<number, Vec3>();
  /** Ends of roads that may not be passed through or bent. */
  const kept = new Set<number>();
  const borders = new Set<number>();
  let next = count;
  /** The way from a city's middle to its gate. */
  const avenues = new Map<number, Vec3[]>();
  const placeOf = (p: number): Vec3 => places.get(p) ?? position[p];
  interface Way { readonly cell: number; readonly cost: number; readonly via: readonly number[] }
  /** Each thing to be joined, with the ways out of it; `via` leads from the thing itself to the cell. */
  const ends = [
    ...cities.map((city) => {
      const id = next++;
      places.set(id, city.centre);
      kept.add(id);
      const ways: Way[] = [];
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        // Along the main street that runs through the middle, which bends with the others.
        let near: readonly [number, number] = [0, 0];
        const line: Vec3[] = [];
        const along = (d: number): Vec3 => {
          const [a, b] = (near = groundAt(city.bend, dx * d, dy * d, near));
          return normalize(addScaled(addScaled(city.centre, city.x, a / R), city.y, b / R));
        };
        // Out of the city at the least, and through its suburbs as far as the ground allows.
        const least = BLOCK * Math.ceil((1.02 * city.radius) / BLOCK), most = BLOCK * Math.floor((AVENUES * reachAt(city.reach, dx, dy) * city.radius) / BLOCK);
        let low = Infinity, last = field.heightAt(city.centre), steepest = 0, length = 0;
        for (let d = STRIDE; d <= least + 1.2 * spacing; d += STRIDE) {
          const h = field.heightAt(along(d));
          low = Math.min(low, h);
          steepest = Math.max(steepest, Math.abs(h - last) / STRIDE);
          last = h;
        }
        if (low < 2.5) continue;
        near = [0, 0];
        last = field.heightAt(city.centre);
        for (let d = STRIDE; d <= Math.max(least, most); d += STRIDE) {
          const p = along(d), h = field.heightAt(p);
          if (d > least && (h < 4 || Math.abs(h - last) > STEEPEST * STRIDE || (d % (2 * BLOCK) === 0 && toll[nearest(p)] > 0))) break;
          last = h;
          if (d % BLOCK === 0 && d >= least) length = d;
        }
        // Back to the last crossing of streets, short of what stopped it.
        if (length > least + 2 * BLOCK) length -= 2 * BLOCK;
        near = [0, 0];
        for (let d = 0; d < length - BLOCK; d += 2 * BLOCK) line.push(along(d));
        const end = along(length), before = along(length - 10), cell = nearest(along(length + 1.2 * spacing));
        if (closed[cell]) continue;
        const gate = next++;
        places.set(gate, end);
        headings.set(gate, normalize([end[0] - before[0], end[1] - before[1], end[2] - before[2]]));
        avenues.set(gate, [...line, end]);
        ways.push({ cell, cost: length + length * (steepest / 0.12) ** 2 + (toll[cell] || 0), via: [id, gate] });
      }
      return { ways, rank: city.radius < VILLAGE ? 0 : 1, size: city.radius };
    }),
    ...crossings.map(({ at, inward }) => {
      const id = next++;
      places.set(id, at);
      headings.set(id, inward);
      kept.add(id);
      borders.add(id);
      const cell = nearest(normalize(addScaled(at, inward, (0.9 * spacing) / R)));
      return { ways: closed[cell] ? [] : [{ cell, cost: 0, via: [id] }], rank: 1, size: 0 };
    }),
  ].filter(({ ways }) => ways.length > 0).sort((a, b) => b.size - a.size);
  if (ends.length < 2) return none;

  /** The rank of each piece of road, by its lower and higher place. */
  const links = new Map<number, Map<number, number>>();
  const link = (a: number, b: number, rank: number): void => {
    for (const [p, q] of [[a, b], [b, a]]) {
      let own = links.get(p);
      if (!own) links.set(p, (own = new Map()));
      own.set(q, Math.max(own.get(q) ?? 0, rank));
    }
  };

  const cost = new Float64Array(count);
  const back = new Int32Array(count);
  const heap = new Heap();
  const waiting = new Set(ends.slice(1));
  while (waiting.size > 0) {
    cost.fill(Infinity);
    back.fill(-1);
    heap.clear();
    /** The way out that a route from a cell began by, if it was not at a road. */
    const origins = new Map<number, Way>();
    const begin = (cell: number, c: number, way?: Way): void => {
      if (c >= cost[cell]) return;
      cost[cell] = c;
      back[cell] = -1;
      heap.push(cell, c);
      if (way) origins.set(cell, way);
    };
    // From every road so far, and every other way out of what they join.
    for (const p of links.keys()) if (p < count) begin(p, 0);
    const joined = ends.filter((e) => !waiting.has(e));
    for (const { ways } of joined) for (const way of ways) begin(way.cell, joined.length > 1 ? AGAIN * way.cost : way.cost, way);
    const goals = new Map<number, { end: (typeof ends)[number]; way: Way }[]>();
    for (const end of waiting) for (const way of end.ways) goals.set(way.cell, [...(goals.get(way.cell) ?? []), { end, way }]);
    let found: { end: (typeof ends)[number]; way: Way } | null = null, least = DEAREST;
    while (heap.size > 0) {
      const c = heap.pop();
      if (heap.last > cost[c]) continue;
      if (cost[c] >= least) break;
      for (const goal of goals.get(c) ?? []) {
        if (cost[c] + goal.way.cost < least) { least = cost[c] + goal.way.cost; found = goal; }
      }
      neighbours(c, (n, diagonal) => {
        if (closed[n]) return;
        // Two roads may not cross between cells, where they would share no junction.
        if (diagonal) {
          const i = c % side, ni = n % side, a = c - i + ni, b = n - ni + i;
          if (links.get(a)?.has(b)) return;
        }
        const d = metres(position[c], position[n]);
        const grade = Math.abs(height[n] - height[c]) / d;
        const total = cost[c] + d * (1 + (grade / STEEP) ** 2 + THROUGH * crowded[n]) + toll[n];
        if (total >= cost[n]) return;
        cost[n] = total;
        back[n] = c;
        heap.push(n, total);
      });
    }
    // What is left cannot be reached.
    if (!found) break;
    waiting.delete(found.end);
    let at = found.way.cell;
    const { rank } = found.end;
    const lead = ({ via, cell }: Way, r: number): void => {
      const all = [...via, cell];
      for (let k = 0; k + 1 < all.length; k++) link(all[k], all[k + 1], r);
    };
    lead(found.way, rank);
    while (back[at] >= 0) {
      link(at, back[at], rank);
      at = back[at];
    }
    const out = origins.get(at);
    if (out) lead(out, rank);
  }
  if (links.size === 0) return none;

  // Chains between junctions, ends and gates become splines.
  const isEnd = (p: number): boolean => kept.has(p) || headings.has(p) || links.get(p)!.size !== 2;
  const stretches: Stretch[] = [];
  const gates = new Set([...headings.keys()].filter((p) => !kept.has(p)));
  const used = new Map<number, Vec3>();
  for (const start of links.keys()) {
    if (!isEnd(start)) continue;
    for (const first of links.get(start)!.keys()) {
      const chain = [start, first];
      let rank = links.get(start)!.get(first)!;
      while (!isEnd(chain[chain.length - 1])) {
        const at = chain[chain.length - 1], from = chain[chain.length - 2];
        const [to] = [...links.get(at)!.keys()].filter((p) => p !== from);
        rank = Math.max(rank, links.get(at)!.get(to)!);
        chain.push(to);
      }
      const last = chain[chain.length - 1];
      // Each chain is met from both ends.
      if (start > last || (start === last && chain[1] > chain[chain.length - 2])) continue;
      const avenue = chain.length === 2 && ((gates.has(start) && kept.has(last)) || (gates.has(last) && kept.has(start)));
      const profile = avenue && rank > 0 ? AVENUE : CLASSES[rank];
      used.set(start, placeOf(start));
      used.set(last, placeOf(last));
      const way = avenue ? avenues.get(gates.has(last) ? last : start)! : ease(chain.map(placeOf));
      if (avenue && gates.has(start)) way.reverse();
      stretches.push({ from: start, to: last, controls: spline(way, avenue ? undefined : headings.get(start), avenue ? undefined : headings.get(last)), profile, width: totalWidth(profile) });
    }
  }
  return { places: used, borders, stretches };
}

/** Takes the corners of the grid out of a line, its ends kept. */
function ease(points: readonly Vec3[]): Vec3[] {
  let line = [...points];
  for (let pass = 0; pass < 4; pass++) {
    line = line.map((p, i) => {
      if (i === 0 || i === line.length - 1) return p;
      const a = line[i - 1], b = line[i + 1];
      return normalize([a[0] + 2 * p[0] + b[0], a[1] + 2 * p[1] + b[1], a[2] + 2 * p[2] + b[2]]);
    });
  }
  // Every second point is enough for what is left.
  return line.length < 5 ? line : line.filter((_, i) => i === line.length - 1 || (i % 2 === 0 && i !== line.length - 2) || i === 0);
}

/** Bezier control points through the line, without its ends, which it leaves and meets along the headings if there are any. */
function spline(p: readonly Vec3[], leave?: Vec3, arrive?: Vec3): Vec3[] {
  const out: Vec3[] = [];
  const n = p.length;
  const third = (i: number): number => chord(p[i], p[i + 1]) / 3;
  const tangent = (i: number): Vec3 => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(n - 1, i + 1)];
    const heading = i === 0 ? leave : i === n - 1 ? arrive : undefined;
    const t = normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    return heading ? (dot(heading, t) < 0 ? [-heading[0], -heading[1], -heading[2]] : heading) : t;
  };
  for (let i = 0; i + 1 < n; i++) {
    if (i > 0) out.push(p[i]);
    const d = third(i);
    out.push(normalize(addScaled(p[i], tangent(i), d)), normalize(addScaled(p[i + 1], tangent(i + 1), -d)));
  }
  return out;
}

/** Numbers by cost, the least first. */
class Heap {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  /** The cost of what `pop` gave last. */
  last = 0;

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = this.costs.length = 0;
  }

  push(item: number, cost: number): void {
    const { items, costs } = this;
    let i = items.length;
    items.push(item);
    costs.push(cost);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (costs[up] <= cost) break;
      items[i] = items[up];
      costs[i] = costs[up];
      i = up;
    }
    items[i] = item;
    costs[i] = cost;
  }

  pop(): number {
    const { items, costs } = this;
    const top = items[0];
    this.last = costs[0];
    const item = items.pop()!, cost = costs.pop()!;
    if (items.length > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= items.length) break;
        if (child + 1 < items.length && costs[child + 1] < costs[child]) child++;
        if (costs[child] >= cost) break;
        items[i] = items[child];
        costs[i] = costs[child];
        i = child;
      }
      items[i] = item;
      costs[i] = cost;
    }
    return top;
  }
}
