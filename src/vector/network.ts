/**
 * The spline network of Bruneton and Neyret 2008: curves are refined by de
 * Casteljau subdivision, and curvilinear coordinates and z-profiles (section
 * 5.2) are computed and cached on whole curves, never on clipped pieces. Flow
 * is conserved at junctions and split by cross-section (Yu et al. 2009, 4.1).
 */
import { PLANET, type Vec3 } from "../contracts.ts";
import { ISLAND_FALL } from "./shape.ts";
import type { FeatureId, ResolvedArea, ResolvedCurve, VectorArea, VectorCurve, VectorNode } from "./types.ts";

const R = PLANET.radius;
/** Longest segment of an outline, metres; an island's grows to keep it at about so many. */
const AREA_STEP = 24;
const ISLAND_SEGMENTS = 320;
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
/** The deepest valley whose sides stay that gentle; land raised higher than this passes over the water. */
export const MAX_CUT = MAX_BANK / BANK_RUN;
/** A river comes down to a lake it would enter too high by this much more slope than its own. */
const APPROACH_SLOPE = 0.02;
/** Bounds on how far the underwater side of a hand-made island may reach, metres. */
const MIN_ISLAND_BANK = 8;
const MAX_ISLAND_BANK = 6000;
/** Mean water speed that gives a source its flow, m/s. */
const SOURCE_SPEED = 0.6;

export interface NodeRecord extends VectorNode {
  /** Water or road level shared by the curves here; NaN until solved. */
  z: number;
  /** The level a river would have here if no lake downstream made it cut in. */
  natural: number;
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
  /** How far below that level its start lies, to come down to a lake further on. */
  excess: number;
}

export interface AreaRecord extends ResolvedArea {
  /** The level the shore gives a lake; `z` is lower where a river flows in below it. */
  readonly shore: number;
  /** The river that lowered `z`. */
  readonly loweredBy?: FeatureId;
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
function refine(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, step: number, depth: number, out: Vec3[], flatness = FLATNESS): void {
  const flat = (flatness / R) ** 2;
  if (depth >= 16 || (Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) * R <= step &&
    offChord2(p1, p0, p3) <= flat && offChord2(p2, p0, p3) <= flat)) {
    out.push(unit(p3[0], p3[1], p3[2]));
    return;
  }
  const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3);
  const d = mid(a, b), e = mid(b, c), f = mid(d, e);
  refine(p0, a, d, f, step, depth + 1, out, flatness);
  refine(f, e, c, p3, step, depth + 1, out, flatness);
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

/** The points of a curve from the first to the last that lie in a lake. */
interface Crossing {
  readonly lake: FeatureId;
  readonly first: number;
  readonly last: number;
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
  // A large island's shore is refined more coarsely, so that a tile can hold it.
  let coarse = 1;
  if (area.island) {
    let around = 0;
    for (let i = 0; i < o.length; i += 3) around += Math.hypot(...o[i].map((x, c) => x - o[(i + 3) % o.length][c])) * R;
    coarse = Math.max(1, around / (ISLAND_SEGMENTS * AREA_STEP));
  }
  for (let i = 0; i + 2 < o.length; i += 3) refine(o[i], o[i + 1], o[i + 2], o[(i + 3) % o.length], coarse * AREA_STEP, 0, points, coarse * FLATNESS);
  const m = metres(points);
  const bounds = new Float64Array(4);
  sphere(m, 0, points.length - 1, area.bankWidth, bounds, 0);
  const c = unit(bounds[0], bounds[1], bounds[2]);
  const e1 = Math.abs(c[2]) < 0.9 ? unit(-c[1], c[0], 0) : unit(0, -c[2], c[1]);
  const e2: Vec3 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
  return { area, points, z, shore: z, m, bounds, e1, e2 };
}

export class Network {
  readonly nodes = new Map<FeatureId, NodeRecord>();
  readonly curves = new Map<FeatureId, CurveRecord>();
  readonly areas = new Map<FeatureId, AreaRecord>();
  private readonly joined = new Map<FeatureId, Set<FeatureId>>();
  /** Lakes whose surface the last `solve` moved. */
  readonly relevelled = new Set<FeatureId>();

  /** `ground` is the terrain without features; `bare` gives the same without paint from the painted height. */
  constructor(
    private readonly ground: (dir: Vec3) => number,
    private readonly bare: (dir: Vec3, height: number) => number = (_, height) => height,
  ) {}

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
    const run = this.building(curve);
    let step = run.next();
    while (!step.done) step = run.next();
    return step.value;
  }

  /** As `build`, pausing every so many samples so that a long curve can spread over frames. */
  *building(curve: VectorCurve): Generator<void, CurveRecord> {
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
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      raw[i] = this.ground(points[i]) - sink;
      if (i % 64 === 63) yield;
    }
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
        if (i % 96 === 93) yield;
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
    return { curve, points, u, z: new Float64Array(n), depth: channelDepth(curve), flow: 0, m, ground, step, chunks, bounds, natural: NaN, excess: 0 };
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
      if (c.buried?.[i]) continue;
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

  /**
   * Marks where a solved river runs deeper than a valley reaches: it is under
   * the land there and comes out again. `natural` is the same river on unpainted
   * ground, whose own gorges stay open; a hand-made one goes under only where
   * paint raised the land, and keeps the gorges it was drawn with.
   */
  bury(id: FeatureId, natural?: CurveRecord): void {
    const c = this.curves.get(id)!;
    if (c.curve.kind !== "river") return;
    const buried = new Uint8Array(c.z.length);
    let any = false;
    for (let i = 0; i < c.z.length; i++) {
      const allowed = MAX_CUT + (natural ? Math.max(0, natural.ground[i] - natural.z[i]) : 0);
      if (c.ground[i] - c.z[i] <= allowed) continue;
      if (!natural) {
        const height = this.ground(c.points[i]);
        if (height - this.bare(c.points[i], height) < 1) continue;
      }
      any = !!(buried[i] = 1);
    }
    this.curves.set(id, { ...c, buried: any ? buried : undefined });
  }

  private lakeLevel(p: Vec3): number | null {
    for (const a of this.areas.values()) {
      if (!a.area.island && insideArea(a, p[0] * R, p[1] * R, p[2] * R)) return a.z;
    }
    return null;
  }

  /** The lakes a curve passes through, in the order it meets them. */
  private crossings(c: CurveRecord): Crossing[] {
    const found: Crossing[] = [];
    const n = c.points.length;
    for (const a of this.areas.values()) {
      const s = a.bounds, b = c.bounds;
      if (a.area.island || Math.hypot(s[0] - b[0], s[1] - b[1], s[2] - b[2]) > s[3] + b[3]) continue;
      let first = -1, last = -1;
      for (let i = 0; i < n; i++) {
        if (!insideArea(a, c.m[3 * i], c.m[3 * i + 1], c.m[3 * i + 2])) continue;
        if (first < 0) first = i;
        last = i;
      }
      if (first < 0) continue;
      // A point beyond the shore each way, so that the whole segment over it is level.
      found.push({ lake: a.area.id, first: first > 1 ? first - 1 : first, last: last < n - 2 ? last + 1 : last });
    }
    return found.sort((p, q) => p.first - q.first);
  }

  private natural(node: NodeRecord): number {
    const lake = this.lakeLevel(node.position);
    if (lake !== null) return lake;
    let low = Infinity;
    for (const c of this.curvesAt(node.id)) {
      if (c.curve.kind !== "river") continue;
      const end = c.curve.to === node.id;
      low = Math.min(low, end && !Number.isNaN(c.natural) ? c.natural : c.ground[end ? c.ground.length - 1 : 0]);
    }
    return Math.max(0, low);
  }

  /** How far below its natural level the rivers leaving a node need it to be. */
  private excess(node: NodeRecord): number {
    if (this.lakeLevel(node.position) !== null) return 0;
    let most = 0;
    for (const c of this.curvesAt(node.id)) if (c.curve.from === node.id && c.curve.kind === "river") most = Math.max(most, c.excess);
    return most;
  }

  private roadLevel(node: NodeRecord): number {
    const lake = this.lakeLevel(node.position);
    if (lake !== null) return lake;
    let sum = 0, roads = 0;
    for (const c of this.curvesAt(node.id)) {
      if (c.curve.kind !== "road") continue;
      sum += c.ground[c.curve.to === node.id ? c.ground.length - 1 : 0];
      roads++;
    }
    return sum / Math.max(1, roads);
  }

  /**
   * Recomputes profiles and flows of the given curves and of whatever their
   * change reaches. Returns every curve that was replaced; `relevelled` lists
   * the lakes whose surface moved.
   *
   * A river is level across a lake, from shore to shore. The lake comes down to
   * a river that would arrive below it, so that it never climbs, and to the
   * land where one leaves it, so that it needs no dam; a river that would
   * arrive above cuts down to the lake's level before the shore.
   */
  solve(dirty: Iterable<FeatureId>): CurveRecord[] {
    const run = this.solving(dirty);
    let step = run.next();
    while (!step.done) step = run.next();
    return step.value;
  }

  /** As `solve`, pausing after each curve so that the work can spread over frames. */
  *solving(dirty: Iterable<FeatureId>): Generator<void, CurveRecord[]> {
    const queue = new Set(dirty);
    const changed = new Map<FeatureId, CurveRecord>();
    const known = new Map<FeatureId, Crossing[]>();
    const crossed = (c: CurveRecord): Crossing[] => {
      let found = known.get(c.curve.id);
      if (!found) known.set(c.curve.id, (found = this.crossings(c)));
      return found;
    };
    const queueLake = (lake: FeatureId): void => {
      for (const c of this.curves.values()) if (c.curve.kind === "river" && crossed(c).some((x) => x.lake === lake)) queue.add(c.curve.id);
    };
    const setLake = (a: AreaRecord, z: number, loweredBy?: FeatureId): void => {
      this.areas.set(a.area.id, { ...a, z, loweredBy });
      this.relevelled.add(a.area.id);
      queueLake(a.area.id);
    };
    this.relevelled.clear();

    // What is downstream of a change may hold levels that no longer hold, and
    // lakes may have been lowered to them: forget both.
    for (const id of queue) {
      const c = this.curves.get(id);
      if (!c || c.curve.kind !== "river") continue;
      c.natural = NaN;
      for (const next of this.curvesAt(c.curve.to)) if (next.curve.from === c.curve.to) queue.add(next.curve.id);
    }
    for (const a of this.areas.values()) {
      if (a.z < a.shore && a.loweredBy !== undefined && (queue.has(a.loweredBy) || !this.curves.has(a.loweredBy))) setLake(a, a.shore);
    }

    // Finding the lakes under a curve is most of the cost, so it pauses too.
    for (const id of queue) {
      const c = this.curves.get(id);
      if (c?.curve.kind !== "river") continue;
      crossed(c);
      yield;
    }

    // A loop in a hand-drawn network would otherwise lower itself for ever.
    let budget = 30 * (this.curves.size + 1);
    for (const id of queue) {
      queue.delete(id);
      const old = this.curves.get(id);
      if (!old || budget-- <= 0) continue;
      const river = old.curve.kind === "river";
      const from = this.nodes.get(old.curve.from)!, to = this.nodes.get(old.curve.to)!;
      const { u, ground } = old;
      const n = ground.length;
      const z = new Float64Array(n);
      const length = u[n - 1] || 1;
      let start: number, end: number, natural = NaN, excess = 0, startNatural = NaN, endNatural = NaN;

      if (river) {
        // The level of the lake each point lies in, NaN outside them.
        const level = new Float64Array(n).fill(NaN);
        startNatural = natural = this.natural(from);
        let next = 0;
        const lakes = crossed(old);
        for (let i = 0; i < n; i++) {
          while (next < lakes.length && lakes[next].first <= i) {
            const x = lakes[next++];
            let a = this.areas.get(x.lake)!;
            // Nor can the lake stand above the land where this river leaves it.
            const holds = Math.max(0, x.last < n - 1 ? Math.min(natural, ground[x.last]) : natural);
            if (holds < a.z - 0.005) {
              setLake(a, holds, id);
              a = this.areas.get(x.lake)!;
            }
            level.fill(a.z, x.first, x.last + 1);
          }
          natural = Number.isNaN(level[i]) ? Math.max(0, Math.min(natural, ground[i])) : Math.min(natural, level[i]);
          z[i] = natural;
        }
        old.natural = natural;
        endNatural = this.natural(to);

        // Cut down to each lake ahead, and to what is needed further downstream.
        let need = this.excess(to), ahead = NaN, last = -1;
        for (let i = n - 1; i >= 0; i--) {
          if (!Number.isNaN(level[i])) {
            if (last < 0) last = i;
            ahead = level[i];
            need = 0;
            continue;
          }
          if (!Number.isNaN(ahead)) need = Math.max(0, z[i] - ahead);
          else if (i < n - 1) need = Math.max(0, need - APPROACH_SLOPE * (u[i + 1] - u[i]));
          ahead = NaN;
          z[i] -= need;
        }
        excess = Number.isNaN(level[0]) ? need : 0;
        old.excess = excess;

        start = startNatural - this.excess(from);
        end = endNatural - this.excess(to);
        // Falls to the junction level below the last lake without ever climbing downstream.
        const below = Math.max(0, last);
        const drop = Math.max(0, z[n - 1] - end);
        for (let i = 0; i < n; i++) {
          if (!Number.isNaN(level[i])) continue;
          const t = i < below ? 0 : (u[i] - u[below]) / (length - u[below] || 1);
          z[i] = Math.min(start, Math.max(end, z[i] - drop * t * t * (3 - 2 * t)));
        }
        if (Number.isNaN(level[0])) z[0] = start;
        if (Number.isNaN(level[n - 1])) z[n - 1] = Math.min(z[n - 1], end);
      } else {
        start = this.roadLevel(from);
        end = this.roadLevel(to);
        for (let i = 0; i < n; i++) {
          const t = u[i] / length;
          z[i] = ground[i] + (1 - t) * (start - ground[0]) + t * (end - ground[n - 1]);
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

      const record: CurveRecord = { ...old, z, flow, natural, excess };
      this.curves.set(id, record);
      changed.set(id, record);

      const differs = (a: number, b: number): boolean => !(Math.abs(a - b) < 0.01);
      for (const [node, nodeZ, nodeNatural] of [[from, start, startNatural], [to, end, endNatural]] as const) {
        if (!differs(node.z, nodeZ) && !(river && differs(node.natural, nodeNatural))) continue;
        node.z = nodeZ;
        node.natural = nodeNatural;
        for (const other of this.joined.get(node.id) ?? []) if (other !== id) queue.add(other);
      }
      if (river && differs(old.flow, flow)) {
        for (const c of this.curvesAt(to.id)) if (c.curve.from === to.id) queue.add(c.curve.id);
      }
      yield;
    }
    return [...changed.values()];
  }

  /** How far out an island's side must reach to meet the bottom, when it stands at `level`. */
  islandBank(area: VectorArea, level: number): number {
    const { points, bounds } = buildArea(area, level);
    const c = unit(bounds[0], bounds[1], bounds[2]);
    const every = Math.ceil(points.length / 48);
    let bank = MIN_ISLAND_BANK;
    for (let pass = 0; pass < 5; pass++) {
      let low = level;
      for (let i = 0; i < points.length; i += every) {
        const p = points[i];
        const out = unit(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        low = Math.min(low, this.ground(unit(p[0] + (out[0] * bank) / R, p[1] + (out[1] * bank) / R, p[2] + (out[2] * bank) / R)));
      }
      const need = Math.min(MAX_ISLAND_BANK, (1.1 * (level - low)) / ISLAND_FALL);
      if (need <= bank) break;
      bank = need;
    }
    return bank;
  }

  /**
   * Level of a lake, or for an island of the water around it. A lake that has a
   * level without paint, `natural`, rises once most of its shore has; any lake
   * comes down to shore that paint lowered, so as not to hang in the air.
   */
  areaLevel(area: VectorArea, natural?: number): number {
    const probe = buildArea(area, 0);
    const [x, y, z] = probe.bounds;
    if (area.island) {
      let best = Infinity, level: number | null = null;
      for (const c of this.curves.values()) {
        if (c.curve.kind !== "river" || Math.hypot(c.bounds[0] - x, c.bounds[1] - y, c.bounds[2] - z) > c.bounds[3]) continue;
        for (let i = 0; i < c.z.length; i++) {
          const d = Math.hypot(c.m[3 * i] - x, c.m[3 * i + 1] - y, c.m[3 * i + 2] - z);
        // Only a river the island stands in: one far off does not set its level.
        if (d < best && d < c.curve.footprintWidth) { best = d; level = c.z[i]; }
        }
      }
      // In the sea the water stands at 0, however deep the bottom lies.
      return level ?? this.lakeLevel(unit(x, y, z)) ?? Math.max(0, this.ground(unit(x, y, z)) - 1);
    }
    // A quarter of the shore lies below the surface and is raised into a bank.
    const shore = probe.points.map((p) => this.ground(p));
    const change = shore.map((h, i) => h - this.bare(probe.points[i], h));
    const quartile = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 2];
    let level = natural === undefined ? quartile(shore) - 0.5 : natural + quartile(change);
    // No further than the ground was lowered: a shore may have dipped under the level before.
    const before = natural ?? quartile(shore.map((h, i) => h - change[i])) - 0.5;
    for (let i = 0; i < shore.length; i++) {
      if (change[i] < -0.01) level = Math.min(level, Math.max(shore[i] + BANK_DROP, before + change[i]));
    }
    return Math.max(0, level);
  }
}
