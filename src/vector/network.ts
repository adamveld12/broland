/**
 * The spline network of Bruneton and Neyret 2008: curves are refined by de
 * Casteljau subdivision, and curvilinear coordinates and z-profiles (section
 * 5.2) are computed and cached on whole curves, never on clipped pieces. Flow
 * is conserved at junctions and split by cross-section (Yu et al. 2009, 4.1).
 */
import { PLANET, type Vec3 } from "../contracts.ts";
import type { FeatureId, ResolvedArea, ResolvedCurve, VectorArea, VectorCurve, VectorNode } from "./types.ts";

const R = PLANET.radius;
/** Segments per bounding sphere of the spatial index. */
export const CHUNK = 32;
/** How far the refined polyline may stray from the spline, metres. */
const FLATNESS = 0.4;
/** The z-profile is the terrain averaged over this distance to each side. */
const SMOOTHING = 120;
/** How far the water may stand above land beside or under it, metres. */
const BANK_DROP = 1.5;
/** How far beside a river its cut is measured, metres. */
const SIDE_REACH = 50;
/** Metres of bank per metre of cut, which keeps the sides gentler than rock shows on. */
const BANK_RUN = 3;
const MAX_BANK = 120;
/** Mean water speed that gives a source its flow, m/s. */
const SOURCE_SPEED = 0.6;

export interface NodeRecord extends VectorNode {
  /** Water or road level shared by the curves here; NaN until solved. */
  z: number;
}

export interface CurveRecord extends ResolvedCurve {
  /** `points` as flat xyz on the sea-level sphere, metres. */
  readonly m: Float64Array;
  /** Smoothed terrain under each point. */
  readonly ground: Float64Array;
  /** Longest segment, metres. */
  readonly step: number;
  /** Bounding sphere (x, y, z, r) of the footprint, per CHUNK segments and overall. */
  readonly chunks: Float64Array;
  readonly bounds: Float64Array;
  /** Level a river reaches at its end if nothing downstream constrains it. */
  natural: number;
}

export interface AreaRecord extends ResolvedArea {
  readonly m: Float64Array;
  readonly bounds: Float64Array;
  /** Tangent axes for the point-in-outline test. */
  readonly e1: Vec3;
  readonly e2: Vec3;
}

export function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

function mid(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

/** Squared distance of p from the chord a-b, in unit-sphere units. */
function offChord2(p: Vec3, a: Vec3, b: Vec3): number {
  const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
  const px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const t = Math.max(0, Math.min(1, (px * x + py * y + pz * z) / (x * x + y * y + z * z || 1)));
  return (px - t * x) ** 2 + (py - t * y) ** 2 + (pz - t * z) ** 2;
}

/** De Casteljau refinement of one cubic; appends every point but the first. */
function refine(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, step: number, depth: number, out: Vec3[]): void {
  const flat = (FLATNESS / R) ** 2;
  if (depth >= 16 || (Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) * R <= step &&
    offChord2(p1, p0, p3) <= flat && offChord2(p2, p0, p3) <= flat)) {
    out.push(unit(p3[0], p3[1], p3[2]));
    return;
  }
  const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3);
  const d = mid(a, b), e = mid(b, c), f = mid(d, e);
  refine(p0, a, d, f, step, depth + 1, out);
  refine(f, e, c, p3, step, depth + 1, out);
}

function metres(points: readonly Vec3[]): Float64Array {
  const m = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) for (let c = 0; c < 3; c++) m[3 * i + c] = points[i][c] * R;
  return m;
}

/** Sphere around points from..to of `m`, grown by `reach`. */
function sphere(m: Float64Array, from: number, to: number, reach: number, out: Float64Array, at: number): void {
  let x = 0, y = 0, z = 0;
  for (let i = from; i <= to; i++) { x += m[3 * i]; y += m[3 * i + 1]; z += m[3 * i + 2]; }
  const n = to - from + 1;
  x /= n; y /= n; z /= n;
  let r = 0;
  for (let i = from; i <= to; i++) r = Math.max(r, Math.hypot(m[3 * i] - x, m[3 * i + 1] - y, m[3 * i + 2] - z));
  out[at] = x; out[at + 1] = y; out[at + 2] = z; out[at + 3] = r + reach;
}

export function channelDepth(curve: Pick<VectorCurve, "kind" | "width">): number {
  return curve.kind === "river" ? Math.min(6, 0.2 + 0.25 * Math.sqrt(curve.width)) : 0;
}

/** Whether a point (metres) lies within the outline. */
export function insideArea(a: AreaRecord, x: number, y: number, z: number): boolean {
  const { m, e1, e2 } = a;
  const n = m.length / 3;
  let inside = false;
  let u0 = 0, v0 = 0;
  for (let i = 0; i <= n; i++) {
    const k = 3 * (i % n);
    const dx = m[k] - x, dy = m[k + 1] - y, dz = m[k + 2] - z;
    const u = dx * e1[0] + dy * e1[1] + dz * e1[2], v = dx * e2[0] + dy * e2[1] + dz * e2[2];
    if (i > 0 && (v0 > 0) !== (v > 0) && u0 + ((u - u0) * -v0) / (v - v0) > 0) inside = !inside;
    u0 = u; v0 = v;
  }
  return inside;
}

export function buildArea(area: VectorArea, z: number): AreaRecord {
  const points: Vec3[] = [];
  const o = area.outline;
  for (let i = 0; i + 2 < o.length; i += 3) refine(o[i], o[i + 1], o[i + 2], o[(i + 3) % o.length], 24, 0, points);
  const m = metres(points);
  const bounds = new Float64Array(4);
  sphere(m, 0, points.length - 1, area.bankWidth, bounds, 0);
  const c = unit(bounds[0], bounds[1], bounds[2]);
  const e1 = Math.abs(c[2]) < 0.9 ? unit(-c[1], c[0], 0) : unit(0, -c[2], c[1]);
  const e2: Vec3 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
  return { area, points, z, m, bounds, e1, e2 };
}

export class Network {
  readonly nodes = new Map<FeatureId, NodeRecord>();
  readonly curves = new Map<FeatureId, CurveRecord>();
  readonly areas = new Map<FeatureId, AreaRecord>();
  private readonly joined = new Map<FeatureId, Set<FeatureId>>();

  /** `ground` is the terrain without features. */
  constructor(private readonly ground: (dir: Vec3) => number) {}

  curvesAt(node: FeatureId): CurveRecord[] {
    return [...(this.joined.get(node) ?? [])].map((id) => this.curves.get(id)!);
  }

  /** Stores a curve whose profile is already known, or a freshly built one. */
  put(record: CurveRecord): void {
    this.curves.set(record.curve.id, record);
    for (const node of [record.curve.from, record.curve.to]) {
      let set = this.joined.get(node);
      if (!set) this.joined.set(node, (set = new Set()));
      set.add(record.curve.id);
    }
  }

  /** Removes a curve; returns the nodes no curve uses any more. */
  drop(id: FeatureId): FeatureId[] {
    const record = this.curves.get(id);
    if (!record) return [];
    this.curves.delete(id);
    const free: FeatureId[] = [];
    for (const node of [record.curve.from, record.curve.to]) {
      const set = this.joined.get(node);
      if (set?.delete(id) && set.size === 0) {
        this.joined.delete(node);
        this.nodes.delete(node);
        free.push(node);
      }
    }
    return free;
  }

  /** Refines the spline and samples the terrain under it; `solve` fills in the profile. */
  build(curve: VectorCurve): CurveRecord {
    const from = this.nodes.get(curve.from)!.position, to = this.nodes.get(curve.to)!.position;
    const control = [from, ...curve.controls, to];
    const step = Math.max(10, Math.min(32, curve.width));
    const points: Vec3[] = [from];
    for (let i = 0; i + 3 < control.length; i += 3) refine(control[i], control[i + 1], control[i + 2], control[i + 3], step, 0, points);
    const m = metres(points);
    const n = points.length;
    const u = new Float64Array(n);
    for (let i = 1; i < n; i++) u[i] = u[i - 1] + Math.hypot(m[3 * i] - m[3 * i - 3], m[3 * i + 1] - m[3 * i - 2], m[3 * i + 2] - m[3 * i - 1]);

    // Rivers sit a little into the ground so that their banks are mostly terrain.
    const sink = curve.kind === "river" ? 0.8 : 0;
    const raw = points.map((p) => this.ground(p) - sink);
    // Where the land beside a river falls away, the water follows it down rather than standing on a dam.
    if (curve.kind === "river") {
      const side = (curve.width / 2 + 10) / R;
      const beside = (i: number, sign: number): number => {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)], p = points[i];
        const t = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        return this.ground(unit(
          p[0] + sign * side * (p[1] * t[2] - p[2] * t[1]),
          p[1] + sign * side * (p[2] * t[0] - p[0] * t[2]),
          p[2] + sign * side * (p[0] * t[1] - p[1] * t[0]),
        ));
      };
      // Every few points, which is enough against land forms and spares most samples.
      for (let i = 0; i < n; i += 3) {
        const low = Math.min(beside(i, 1), beside(i, -1)) + BANK_DROP - sink;
        for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < n) raw[k] = Math.min(raw[k], low);
      }
    }
    const ground = new Float64Array(n);
    let lo = 0, hi = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      // A window that shrinks towards the ends keeps a node's level independent of each curve.
      const half = Math.min(SMOOTHING, u[i], u[n - 1] - u[i]);
      while (hi < n && u[hi] <= u[i] + half + 1e-3) sum += raw[hi++];
      while (lo < i && u[lo] < u[i] - half - 1e-3) sum -= raw[lo++];
      while (hi > i + 1 && u[hi - 1] > u[i] + half + 1e-3) sum -= raw[--hi];
      while (lo > 0 && u[lo - 1] >= u[i] - half - 1e-3) sum += raw[--lo];
      // The average may not stand far above a dip in the land.
      ground[i] = Math.min(sum / (hi - lo), raw[i] + BANK_DROP);
    }

    const reach = curve.footprintWidth / 2;
    const count = Math.max(1, Math.ceil((n - 1) / CHUNK));
    const chunks = new Float64Array(4 * count);
    for (let c = 0; c < count; c++) sphere(m, c * CHUNK, Math.min(n - 1, (c + 1) * CHUNK), reach, chunks, 4 * c);
    const bounds = new Float64Array(4);
    sphere(m, 0, n - 1, reach, bounds, 0);
    return { curve, points, u, z: new Float64Array(n), depth: channelDepth(curve), flow: 0, m, ground, step, chunks, bounds, natural: NaN };
  }

  /**
   * Gives a river in a cut room for gentle sides: the deeper it lies, the wider
   * the banks over which the terrain comes down to it.
   */
  slope(id: FeatureId): void {
    const c = this.curves.get(id)!;
    const { width, footprintWidth } = c.curve;
    // How far the higher side stands above the water, a little way out.
    const side = (width / 2 + SIDE_REACH) / R;
    const cut: number[] = [];
    for (let i = 1; i + 1 < c.points.length; i += 6) {
      const a = c.points[i - 1], b = c.points[i + 1], p = c.points[i];
      const t = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const at = (sign: number): number => this.ground(unit(
        p[0] + sign * side * (p[1] * t[2] - p[2] * t[1]),
        p[1] + sign * side * (p[2] * t[0] - p[0] * t[2]),
        p[2] + sign * side * (p[0] * t[1] - p[1] * t[0]),
      ));
      cut.push(Math.max(at(1), at(-1), this.ground(p)) - c.z[i]);
    }
    if (cut.length === 0) return;
    cut.sort((a, b) => a - b);
    const wanted = width + 2 * Math.min(MAX_BANK, BANK_RUN * cut[Math.floor(0.9 * (cut.length - 1))]);
    if (wanted <= footprintWidth) return;
    const grow = (wanted - footprintWidth) / 2;
    const chunks = c.chunks.slice(), bounds = c.bounds.slice();
    for (let i = 3; i < chunks.length; i += 4) chunks[i] += grow;
    bounds[3] += grow;
    this.curves.set(id, { ...c, curve: { ...c.curve, footprintWidth: wanted }, chunks, bounds });
  }

  private lakeLevel(p: Vec3): number | null {
    for (const a of this.areas.values()) {
      if (!a.area.island && insideArea(a, p[0] * R, p[1] * R, p[2] * R)) return a.z;
    }
    return null;
  }

  private nodeLevel(node: NodeRecord): number {
    const lake = this.lakeLevel(node.position);
    if (lake !== null) return lake;
    let low = Infinity, sum = 0, roads = 0;
    for (const c of this.curvesAt(node.id)) {
      const end = c.curve.to === node.id;
      const ground = c.ground[end ? c.ground.length - 1 : 0];
      if (c.curve.kind === "road") { sum += ground; roads++; }
      else low = Math.min(low, end && !Number.isNaN(c.natural) ? c.natural : ground);
    }
    return low === Infinity ? sum / Math.max(1, roads) : Math.max(0, low);
  }

  /**
   * Recomputes profiles and flows of the given curves and of whatever their
   * change reaches. Returns every curve that was replaced.
   */
  solve(dirty: Iterable<FeatureId>): CurveRecord[] {
    const queue = new Set(dirty);
    const changed = new Map<FeatureId, CurveRecord>();
    // A loop in a hand-drawn network would otherwise lower itself for ever.
    let budget = 8 * (this.curves.size + 1);
    for (const id of queue) {
      queue.delete(id);
      const old = this.curves.get(id);
      if (!old || budget-- <= 0) continue;
      const river = old.curve.kind === "river";
      const from = this.nodes.get(old.curve.from)!, to = this.nodes.get(old.curve.to)!;
      const n = old.ground.length;
      const z = new Float64Array(n);

      const start = this.nodeLevel(from);
      let natural = start;
      if (river) {
        for (let i = 0; i < n; i++) {
          natural = Math.max(0, Math.min(natural, old.ground[i]));
          z[i] = natural;
        }
      }
      old.natural = river ? natural : NaN;
      const end = this.nodeLevel(to);
      const length = old.u[n - 1] || 1;
      if (river) {
        // Falls or rises to the junction level without ever climbing downstream.
        const drop = Math.max(0, natural - end);
        for (let i = 0; i < n; i++) {
          const t = old.u[i] / length;
          z[i] = Math.min(start, Math.max(end, z[i] - drop * t * t * (3 - 2 * t)));
        }
        z[0] = start;
        z[n - 1] = Math.min(start, end);
      } else {
        for (let i = 0; i < n; i++) {
          const t = old.u[i] / length;
          z[i] = old.ground[i] + (1 - t) * (start - old.ground[0]) + t * (end - old.ground[n - 1]);
        }
      }

      let flow = 0;
      if (river) {
        const section = (c: CurveRecord): number => c.curve.width * c.depth;
        let inflow = 0, outflow = 0, sources = true;
        for (const c of this.curvesAt(from.id)) {
          if (c.curve.kind !== "river") continue;
          if (c.curve.to === from.id) { inflow += c.flow; sources = false; }
          else outflow += section(c);
        }
        flow = sources ? SOURCE_SPEED * (2 / 3) * section(old) : (inflow * section(old)) / outflow;
      }

      const record: CurveRecord = { ...old, z, flow, natural: old.natural };
      this.curves.set(id, record);
      changed.set(id, record);

      const moved = (node: NodeRecord, level: number): boolean => !(Math.abs(node.z - level) < 0.01);
      for (const [node, level] of [[from, start], [to, end]] as const) {
        if (!moved(node, level)) continue;
        node.z = level;
        for (const other of this.joined.get(node.id) ?? []) if (other !== id) queue.add(other);
      }
      if (river && !(Math.abs(old.flow - flow) < 0.01)) {
        for (const c of this.curvesAt(to.id)) if (c.curve.from === to.id) queue.add(c.curve.id);
      }
    }
    return [...changed.values()];
  }

  /** Level of a lake, or for an island of the river around it. */
  areaLevel(area: VectorArea): number {
    const probe = buildArea(area, 0);
    const [x, y, z] = probe.bounds;
    if (area.island) {
      let best = Infinity, level: number | null = null;
      for (const c of this.curves.values()) {
        if (c.curve.kind !== "river" || Math.hypot(c.bounds[0] - x, c.bounds[1] - y, c.bounds[2] - z) > c.bounds[3]) continue;
        for (let i = 0; i < c.z.length; i++) {
          const d = Math.hypot(c.m[3 * i] - x, c.m[3 * i + 1] - y, c.m[3 * i + 2] - z);
          if (d < best) { best = d; level = c.z[i]; }
        }
      }
      return level ?? this.lakeLevel(unit(x, y, z)) ?? this.ground(unit(x, y, z)) - 1;
    }
    // A quarter of the shore lies below the surface and is raised into a bank.
    const shore = probe.points.map((p) => this.ground(p)).sort((a, b) => a - b);
    return Math.max(0, shore[shore.length >> 2] - 0.5);
  }
}
