/**
 * Velocity of a steady flow from its boundaries, after Yu, Neyret, Bruneton and
 * Holzschuch 2009, "Scalable real-time animation of rivers", sections 4 and 7.
 *
 * Positions are metres in surface axes on the sea-level sphere, 64-bit.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import type { FeatureId, ResolvedArea, ResolvedCurve } from "../vector/types.ts";

/** p of equation 2: above 1 the flow stops at the banks, as in a river. */
const POWER = 1.2;
/** Segments per bounding sphere. */
const CHUNK = 8;

export const toMetres = (radius: number, dir: Vec3): [number, number, number] =>
  [dir[0] * radius, dir[1] * radius, dir[2] * radius];

/** East and north at a point; east x north = up. */
export function tangentBasis(p: ArrayLike<number>): { east: [number, number, number]; north: [number, number, number] } {
  const length = Math.hypot(p[0], p[1], p[2]);
  const ux = p[0] / length, uy = p[1] / length, uz = p[2] / length;
  let ex = -uy, ey = ux, ez = 0;
  let n = Math.hypot(ex, ey);
  if (n < 1e-6) { ex = 1; ey = 0; n = 1; }
  ex /= n; ey /= n;
  return { east: [ex, ey, ez], north: [uy * ez - uz * ey, uz * ex - ux * ez, ux * ey - uy * ex] };
}

/** Line segments with a two-level bounding sphere hierarchy for nearest queries. */
export class Segments {
  private readonly data: number[] = [];
  private spheres: Float64Array | null = null;
  private bound = [0, 0, 0, 0];
  /** Index and parameter of the segment found by the last `distance`. */
  index = 0;
  t = 0;

  add(a: ArrayLike<number>, b: ArrayLike<number>): void {
    this.data.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    this.spheres = null;
  }

  private get count(): number {
    return this.data.length / 6;
  }

  /** Distance to the nearest segment, or `limit` if none is nearer. */
  distance(x: number, y: number, z: number, limit: number): number {
    const spheres = this.spheres ?? this.build();
    const b = this.bound;
    // Squared distances and no Math.hypot: this is the hot path.
    const bx = x - b[0], by = y - b[1], bz = z - b[2];
    if (bx * bx + by * by + bz * bz >= (limit + b[3]) * (limit + b[3])) return limit;
    const data = this.data;
    let best = limit;
    for (let c = 0; c * 4 < spheres.length; c++) {
      const dx = x - spheres[c * 4], dy = y - spheres[c * 4 + 1], dz = z - spheres[c * 4 + 2];
      const reach = best + spheres[c * 4 + 3];
      if (dx * dx + dy * dy + dz * dz >= reach * reach) continue;
      const end = Math.min((c + 1) * CHUNK, this.count);
      for (let i = c * CHUNK; i < end; i++) {
        const o = i * 6;
        const ax = data[o], ay = data[o + 1], az = data[o + 2];
        const ex = data[o + 3] - ax, ey = data[o + 4] - ay, ez = data[o + 5] - az;
        const px = x - ax, py = y - ay, pz = z - az;
        const t = Math.max(0, Math.min(1, (px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez || 1)));
        const qx = px - ex * t, qy = py - ey * t, qz = pz - ez * t;
        const d = Math.sqrt(qx * qx + qy * qy + qz * qz);
        if (d < best) {
          best = d;
          this.index = i;
          this.t = t;
        }
      }
    }
    return best;
  }

  private build(): Float64Array {
    const spheres = new Float64Array(Math.ceil(this.count / CHUNK) * 4);
    for (let c = 0; c * 4 < spheres.length; c++) {
      spheres.set(sphereOf(this.data, c * CHUNK * 6, Math.min((c + 1) * CHUNK * 6, this.data.length)), c * 4);
    }
    this.bound = sphereOf(this.data, 0, this.data.length);
    return (this.spheres = spheres);
  }
}

function sphereOf(data: number[], from: number, to: number): number[] {
  let x = 0, y = 0, z = 0, r = 0;
  const n = (to - from) / 3 || 1;
  for (let i = from; i < to; i += 3) { x += data[i]; y += data[i + 1]; z += data[i + 2]; }
  x /= n; y /= n; z /= n;
  for (let i = from; i < to; i += 3) r = Math.max(r, Math.hypot(data[i] - x, data[i + 1] - y, data[i + 2] - z));
  return [x, y, z, r];
}

interface River {
  readonly source: ResolvedCurve;
  /** Half width. */
  readonly r: number;
  readonly points: [number, number, number][];
  readonly centre: Segments;
  component: number;
  /** Stream function on the right and left bank; left - right = volume flow. */
  psiRight: number;
  psiLeft: number;
}

interface Lake {
  readonly z: number;
  readonly east: Vec3;
  readonly north: Vec3;
  readonly origin: Vec3;
  /** Outline as x, y pairs in the tangent plane at `origin`. */
  readonly outline: Float64Array;
  readonly edge: Segments;
  /** Furthest outline point from `origin`. */
  readonly reach: number;
  /** Outline in metres. */
  readonly points: readonly [number, number, number][];
}

/** Geometry is built once per resolved feature and shared by every `Flow`. */
const shapes = new WeakMap<ResolvedCurve, { points: [number, number, number][]; centre: Segments }>();
const lakeShapes = new WeakMap<ResolvedArea, Lake>();

function shapeOf(radius: number, source: ResolvedCurve): { points: [number, number, number][]; centre: Segments } {
  let shape = shapes.get(source);
  if (!shape) {
    const points = source.points.map((p) => toMetres(radius, p));
    const centre = new Segments();
    for (let i = 1; i < points.length; i++) centre.add(points[i - 1], points[i]);
    shapes.set(source, (shape = { points, centre }));
  }
  return shape;
}

function lakeOf(radius: number, area: ResolvedArea): Lake {
  let lake = lakeShapes.get(area);
  if (lake) return lake;
  const points = area.points.map((p) => toMetres(radius, p));
  const origin = points[0];
  const { east, north } = tangentBasis(origin);
  const outline = new Float64Array(points.length * 2);
  const edge = new Segments();
  let reach = 0;
  points.forEach((p, i) => {
    const dx = p[0] - origin[0], dy = p[1] - origin[1], dz = p[2] - origin[2];
    outline[i * 2] = dx * east[0] + dy * east[1] + dz * east[2];
    outline[i * 2 + 1] = dx * north[0] + dy * north[1] + dz * north[2];
    reach = Math.max(reach, Math.hypot(dx, dy, dz));
    edge.add(p, points[(i + 1) % points.length]);
  });
  lakeShapes.set(area, (lake = { z: area.z, east, north, origin, outline, edge, reach, points }));
  return lake;
}

/** A connected boundary: the stream function is constant along it. */
interface Boundary {
  readonly psi: number;
  /** -1 for islands, which every component sees. */
  readonly component: number;
  readonly segments: Segments;
}

export interface WaterSample {
  /** Water depth; 0 outside water. */
  depth: number;
  /** Surface above sea level of the water here, or of the nearest water. */
  z: number;
}

/** Depth at distance `d` inside the outline of a lake; matches the bed that src/vector carves. */
export function lakeDepth(d: number): number {
  const t = Math.max(0, Math.min(1, d / 40));
  return 6 * t * (2 - t);
}

export class Flow {
  private readonly rivers: River[] = [];
  private readonly lakes: Lake[] = [];
  private readonly islands: Lake[] = [];
  private boundaries: Boundary[] | null = null;
  private building: Generator<void, void> | null = null;
  private readonly found: WaterSample = { depth: 0, z: 0 };
  /** Local quantities of the last `psi` call's containing river. */
  private searchRadius = 0;
  private component = 0;

  constructor(
    readonly body: Body,
    curves: readonly ResolvedCurve[],
    areas: readonly ResolvedArea[],
    curvesAt: (node: FeatureId) => readonly ResolvedCurve[] = () => [],
  ) {
    // Curves that leave the local set still take part in their junctions.
    const all = new Set<ResolvedCurve>();
    for (const c of curves) {
      if (c.curve.kind !== "river") continue;
      all.add(c);
      for (const node of [c.curve.from, c.curve.to]) for (const n of curvesAt(node)) if (n.curve.kind === "river") all.add(n);
    }
    for (const source of all) {
      if (source.points.length < 2) continue;
      this.rivers.push({ ...shapeOf(body.radius, source), source, r: source.curve.width / 2, component: -1, psiRight: 0, psiLeft: 0 });
    }
    for (const area of areas) {
      if (area.points.length < 3) continue;
      const lake = lakeOf(body.radius, area);
      if (area.area.island) this.islands.push(lake);
      else this.lakes.push(lake);
    }
  }

  get empty(): boolean {
    return this.rivers.length === 0 && this.lakes.length === 0;
  }

  /** Depth and surface height at a point. The result is reused by the next call. */
  sample(x: number, y: number, z: number): WaterSample {
    // The network lies on the sea-level sphere; drop the point onto it.
    const k = this.body.radius / Math.sqrt(x * x + y * y + z * z);
    x *= k;
    y *= k;
    z *= k;
    const out = this.found;
    out.depth = 0;
    out.z = 0;
    // Water further away than this has no say in the height.
    let nearest = 2_000;
    for (const river of this.rivers) {
      // Beyond the banks only the nearest river matters, for its height.
      const d = river.centre.distance(x, y, z, Math.max(river.r, out.depth > 0 ? 0 : nearest + river.r));
      const inside = d < river.r;
      const depth = inside ? river.source.depth * (1 - (d / river.r) ** 2) : 0;
      if (depth <= out.depth && (out.depth > 0 || d - river.r >= nearest)) continue;
      const { index, t } = river.centre;
      if (river.source.buried?.[index]) continue;
      out.z = river.source.z[index] + (river.source.z[index + 1] - river.source.z[index]) * t;
      out.depth = Math.max(out.depth, depth);
      nearest = d - river.r;
    }
    for (const lake of this.lakes) {
      if (insidePolygon(lake, x, y, z)) {
        const depth = lakeDepth(lake.edge.distance(x, y, z, 40));
        if (depth > out.depth) { out.depth = depth; out.z = lake.z; }
      } else if (out.depth <= 0) {
        const d = lake.edge.distance(x, y, z, nearest);
        if (d >= nearest) continue;
        nearest = d;
        out.z = lake.z;
      }
    }
    if (out.depth > 0) for (const lake of this.islands) if (insidePolygon(lake, x, y, z)) out.depth = 0;
    return out;
  }

  /** The lake at a point on the sea-level sphere, by its true outline; depth 0 outside lakes. The result is reused. */
  lakeAt(x: number, y: number, z: number): WaterSample {
    const out = this.found;
    out.depth = 0;
    out.z = 0;
    for (const lake of this.lakes) {
      if (!insidePolygon(lake, x, y, z)) continue;
      const depth = lakeDepth(lake.edge.distance(x, y, z, 40));
      if (depth <= out.depth) continue;
      out.depth = depth;
      out.z = lake.z;
    }
    return out;
  }

  /** Whether any water lies within `reach` of a point on the sea-level sphere. */
  touches(x: number, y: number, z: number, reach: number): boolean {
    return this.rivers.some((river) => river.centre.distance(x, y, z, river.r + reach) < river.r + reach)
      || this.lakes.some((lake) => insidePolygon(lake, x, y, z) || lake.edge.distance(x, y, z, reach) < reach);
  }

  /**
   * Computes the boundary values (section 4) for about `budget` milliseconds,
   * over the banks within `radius` of `focus`. True once velocities are ready.
   */
  prepare(budget: number, focus: Vec3, radius: number): boolean {
    if (this.boundaries) return true;
    this.building ??= this.buildBoundaries(focus, radius);
    const began = performance.now();
    while (!this.building.next().done) if (performance.now() - began > budget) return false;
    return true;
  }

  /** Velocity of the water, m/s, written to `out` at `at`. */
  velocity(x: number, y: number, z: number, out: Float32Array | Float64Array, at = 0): void {
    out[at] = out[at + 1] = out[at + 2] = 0;
    let width = 0, depth = 0, deepest = 0, component = -1;
    for (const river of this.rivers) {
      const d = river.centre.distance(x, y, z, river.r);
      if (d >= river.r) continue;
      const here = river.source.depth * (1 - (d / river.r) ** 2);
      width = Math.max(width, river.source.curve.width);
      deepest = Math.max(deepest, river.source.depth);
      if (here >= depth) { depth = here; component = river.component; }
    }
    if (component < 0 || !this.boundaries) return;
    // s of equation 2: it must reach both banks and the branches of a junction.
    this.searchRadius = 2 * width;
    this.component = component;
    const step = Math.min(0.5, width * 0.02);
    const { east, north } = tangentBasis([x, y, z]);
    const here = this.psi(x, y, z);
    const alongEast = this.psi(x + east[0] * step, y + east[1] * step, z + east[2] * step);
    const alongNorth = this.psi(x + north[0] * step, y + north[1] * step, z + north[2] * step);
    // v = curl(psi up) / h. The section average keeps h away from 0 at the banks.
    const h = Math.max(depth, 0.4 * deepest, 0.2) * step;
    let ve = (alongNorth - here) / h, vn = -(alongEast - here) / h;
    const speed = Math.hypot(ve, vn);
    if (speed > 5) { ve *= 5 / speed; vn *= 5 / speed; }
    for (let i = 0; i < 3; i++) out[at + i] = east[i] * ve + north[i] * vn;
  }

  /** Equations 1 to 3. */
  private psi(x: number, y: number, z: number, boundaries = this.boundaries!): number {
    let sum = 0, weights = 0;
    for (const boundary of boundaries) {
      if (boundary.component >= 0 && boundary.component !== this.component) continue;
      const s = this.searchRadius;
      const d = boundary.segments.distance(x, y, z, s);
      if (d >= s) continue;
      if (d < 1e-3) return boundary.psi;
      const t = 1 - d / s;
      const w = d ** -POWER * t * t * t * (t * (6 * t - 15) + 10);
      sum += w * boundary.psi;
      weights += w;
    }
    return weights > 0 ? sum / weights : 0;
  }

  /** Stream function values on every bank and island (section 4). */
  private *buildBoundaries(focus: Vec3, radius: number): Generator<void, void> {
    this.assignStream();
    const found = new Map<string, Boundary>();
    const boundaryFor = (component: number, psi: number): Segments => {
      const key = `${component}:${Math.round(psi * 100)}`;
      let boundary = found.get(key);
      if (!boundary) found.set(key, (boundary = { psi, component, segments: new Segments() }));
      return boundary.segments;
    };

    for (const river of this.rivers) {
      const { points, r } = river;
      const spacing = Math.max(2, Math.min(40, r / 2));
      const sides = [boundaryFor(river.component, river.psiLeft), boundaryFor(river.component, river.psiRight)];
      const previous: (number[] | null)[] = [null, null];
      for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i], b = points[i + 1];
        const tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
        const length = Math.hypot(tx, ty, tz) || 1;
        const x = a[0] + tx / 2, y = a[1] + ty / 2, z = a[2] + tz / 2;
        if (Math.hypot(x - focus[0], y - focus[1], z - focus[2]) > radius + length) {
          previous[0] = previous[1] = null;
          continue;
        }
        // Only water beside this piece can cover its banks.
        const reach = r + length / 2;
        const rivers = this.rivers.filter((o) => o !== river && o.centre.distance(x, y, z, o.r + reach) < o.r + reach);
        const lakes = this.lakes.filter((lake) => lake.edge.distance(x, y, z, reach) < reach || insidePolygon(lake, x, y, z));
        // left = up x tangent
        const lx = a[1] * tz - a[2] * ty, ly = a[2] * tx - a[0] * tz, lz = a[0] * ty - a[1] * tx;
        const k = r / (Math.hypot(lx, ly, lz) || 1);
        const steps = Math.ceil(length / spacing);
        for (let side = 0; side < 2; side++) {
          const across = side === 0 ? k : -k;
          for (let j = previous[side] ? 1 : 0; j <= steps; j++) {
            const t = j / steps;
            const q = [a[0] + tx * t + lx * across, a[1] + ty * t + ly * across, a[2] + tz * t + lz * across];
            // A bank that runs through other water bounds nothing.
            const open = !rivers.some((o) => o.centre.distance(q[0], q[1], q[2], o.r * 0.97) < o.r * 0.97)
              && !lakes.some((lake) => insidePolygon(lake, q[0], q[1], q[2]));
            const last = previous[side];
            if (open && last) sides[side].add(last, q);
            previous[side] = open ? q : null;
          }
        }
        if (i % 32 === 31) yield;
      }
      yield;
    }

    // An island takes the value the channel would have at its centre (section 4.3).
    const banks = [...found.values()];
    const islands: Boundary[] = [];
    for (const { points } of this.islands) {
      const centre = [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);
      let host: River | null = null, best = 1e9;
      for (const river of this.rivers) {
        const d = river.centre.distance(centre[0], centre[1], centre[2], river.r);
        if (d < river.r && d < best) { host = river; best = d; }
      }
      if (!host) continue;
      const segments = new Segments();
      points.forEach((p, i) => segments.add(p, points[(i + 1) % points.length]));
      this.searchRadius = 2 * host.source.curve.width;
      this.component = host.component;
      islands.push({ psi: this.psi(centre[0], centre[1], centre[2], banks), component: -1, segments });
      yield;
    }
    this.boundaries = banks.concat(islands);
  }

  /**
   * Walks the network. Going counterclockwise round a node, the stream function
   * rises by the flow of each outgoing curve and falls by each incoming one.
   */
  private assignStream(): void {
    const nodes = new Map<FeatureId, River[]>();
    for (const river of this.rivers) {
      for (const id of [river.source.curve.from, river.source.curve.to]) {
        let list = nodes.get(id);
        if (!list) nodes.set(id, (list = []));
        list.push(river);
      }
    }
    const angle = (river: River, node: FeatureId): number => {
      const out = river.source.curve.from === node;
      const n = river.points.length;
      const at = river.points[out ? 0 : n - 1];
      // Far enough along to be clear of the shared point.
      const next = river.points[out ? Math.min(2, n - 1) : Math.max(n - 3, 0)];
      const { east, north } = tangentBasis(at);
      const d = [next[0] - at[0], next[1] - at[1], next[2] - at[2]];
      return Math.atan2(d[0] * north[0] + d[1] * north[1] + d[2] * north[2], d[0] * east[0] + d[1] * east[1] + d[2] * east[2]);
    };
    for (const [node, list] of nodes) {
      const angles = new Map(list.map((river) => [river, angle(river, node)]));
      list.sort((a, b) => angles.get(a)! - angles.get(b)!);
    }

    let component = 0;
    for (const root of this.rivers) {
      if (root.component >= 0) continue;
      root.component = component;
      root.psiRight = 0;
      root.psiLeft = root.source.flow;
      const queue = [root];
      for (let head = 0; head < queue.length; head++) {
        const known = queue[head];
        for (const node of [known.source.curve.from, known.source.curve.to]) {
          const list = nodes.get(node)!;
          const start = list.indexOf(known);
          let across = known.source.curve.from === node ? known.psiLeft : known.psiRight;
          for (let k = 1; k < list.length; k++) {
            const river = list[(start + k) % list.length];
            const out = river.source.curve.from === node;
            const flow = river.source.flow;
            const right = out ? across : across - flow;
            across += out ? flow : -flow;
            if (river.component >= 0) continue;
            river.component = component;
            river.psiRight = right;
            river.psiLeft = right + flow;
            queue.push(river);
          }
        }
      }
      component++;
    }
  }
}

function insidePolygon(lake: Lake, x: number, y: number, z: number): boolean {
  const { origin, east, north, outline } = lake;
  const dx = x - origin[0], dy = y - origin[1], dz = z - origin[2];
  if (dx * dx + dy * dy + dz * dz > lake.reach * lake.reach) return false;
  const px = dx * east[0] + dy * east[1] + dz * east[2];
  const py = dx * north[0] + dy * north[1] + dz * north[2];
  let inside = false;
  for (let i = 0, j = outline.length - 2; i < outline.length; j = i, i += 2) {
    const ax = outline[i], ay = outline[i + 1], bx = outline[j], by = outline[j + 1];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
