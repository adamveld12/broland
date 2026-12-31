/**
 * The spline network of Bruneton and Neyret 2008: curves are refined by de
 * Casteljau subdivision, and curvilinear coordinates and z-profiles (section
 * 5.2) are computed and cached on whole curves, never on clipped pieces. Flow
 * is conserved at junctions and split by cross-section (Yu et al. 2009, 4.1).
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { SURFACE } from "../roads/profile.ts";
import { deckLine, deckSegments, floorAt, overDips, overFords, overWater, settle, trim, type Spans, type Waters } from "./bridge.ts";
import { ISLAND_FALL } from "./shape.ts";
import type { FeatureId, ResolvedArea, ResolvedCurve, VectorArea, VectorCurve, VectorNode } from "./types.ts";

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
/** How far from a node an arm that has left another's channel is still looked for in it, metres along its course. */
const REJOIN = 400;
/** A river comes down to a lake it would enter too high by this much more slope than its own. */
const APPROACH_SLOPE = 0.02;
/** Bounds on how far the underwater side of a hand-made island may reach, metres. */
const MIN_ISLAND_BANK = 8;
const MAX_ISLAND_BANK = 6000;
/** Mean water speed that gives a source its flow, m/s. */
const SOURCE_SPEED = 0.6;
/** Steepest a paved road and a loose one climb, where the land allows. */
const PAVED_GRADE = 0.1;
const LOOSE_GRADE = 0.15;
/** Steepest a town's street climbs: steeper than the ground it is to lie on, as old streets are. */
const STREET_GRADE = 0.18;
/** A street's piece is halved where the ground under its middle departs this far from it, down to the shortest, metres. */
const SAG = 0.3;
const SHORTEST = 5;
/** Deepest cut or highest fill that holds a road to its gradient; on a steeper hill it climbs harder. */
const MAX_EARTHWORK = 20;
/** A road's profile starts from the land averaged over this distance to each side. */
const ROAD_SMOOTHING = 30;
/** A road fords water this far above its surface, metres. */
const FORD = 0.2;
/** Metres of a road's side slope per metre of cut or fill (its steepest is then about 1 in 2), and how far it may reach. */
const ROAD_RUN = 2.5;
const MIN_ROAD_SIDE = 6;
export const MAX_ROAD_SIDE = 60;
const BANK_STRIDE = 4;
/** The most a road's half footprint changes per metre along it. */
const BANK_TAPER = 0.25;
/** Radius of the paved corners where roads meet, metres, as in src/roads. */
const CORNER = 6;
/** No deck comes closer than this to a junction, metres, nor than where its corners end. */
const JUNCTION_KEEP = 15;
/** Arms closer together than this angle count as this far apart. */
const SHARPEST = (25 * Math.PI) / 180;

export interface NodeRecord extends VectorNode {
  /** Water or road level shared by the curves here; NaN until solved. */
  z: number;
  /** The level a river would have here if no lake downstream made it cut in. */
  natural: number;
  /** Where a generated road goes on in the next basin: it is level with the ground there, which both know. */
  readonly border?: boolean;
}

export interface CurveRecord extends ResolvedCurve {
  /** `points` as flat xyz on the sea-level sphere, metres. */
  readonly m: Float64Array;
  /** Smoothed terrain under each point. */
  readonly ground: Float64Array;
  /** Longest segment, metres. */
  readonly step: number;
  /** Which of a street's pieces `halve` halved, saved so that it gets the same points again. */
  readonly halved?: readonly number[];
  /** A road's half footprint at each point, out to where its cut or fill meets the ground. */
  readonly banks?: Float64Array;
  /** How far a road stays level from its start and from its end, as last solved; not saved. */
  readonly landing?: readonly [number, number];
  /** Of each segment of a road: see `deckSegments`. Absent without a bridge. */
  readonly deck?: Uint8Array;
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
function refine(radius: number, p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, step: number, depth: number, out: Vec3[], flatness = FLATNESS): void {
  const flat = (flatness / radius) ** 2;
  if (depth >= 16 || (Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) * radius <= step &&
    offChord2(p1, p0, p3) <= flat && offChord2(p2, p0, p3) <= flat)) {
    out.push(unit(p3[0], p3[1], p3[2]));
    return;
  }
  const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3);
  const d = mid(a, b), e = mid(b, c), f = mid(d, e);
  refine(radius, p0, a, d, f, step, depth + 1, out, flatness);
  refine(radius, f, e, c, p3, step, depth + 1, out, flatness);
}

/** The point `offset` metres to the side of points[i], square to the line there; the sign picks the side. */
function beside(radius: number, points: readonly Vec3[], i: number, offset: number): Vec3 {
  const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], p = points[i];
  const t = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const side = offset / radius;
  return unit(
    p[0] + side * (p[1] * t[2] - p[2] * t[1]),
    p[1] + side * (p[2] * t[0] - p[0] * t[2]),
    p[2] + side * (p[0] * t[1] - p[1] * t[0]),
  );
}

function metres(radius: number, points: readonly Vec3[]): Float64Array {
  const m = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) for (let c = 0; c < 3; c++) m[3 * i + c] = points[i][c] * radius;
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
  const { m, e1, e2, bounds: b } = a;
  if ((b[0] - x) ** 2 + (b[1] - y) ** 2 + (b[2] - z) ** 2 > b[3] ** 2) return false;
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

/** The longest segment of a curve's polyline, metres. */
const lineStep = ({ step, width }: VectorCurve): number => step ?? Math.max(10, Math.min(32, width));

/**
 * A town's street, which stays close to its ground: it is not smoothed, has no
 * level landings and may be steep. Else junctions 20 m apart would have it in
 * cuttings, and a side street would leave a step where distant tiles drop it.
 */
const hugs = (curve: VectorCurve): boolean => curve.step !== undefined || !!curve.minor;

const gradeOf = (curve: VectorCurve): number =>
  hugs(curve) ? STREET_GRADE : SURFACE[curve.profile!.surface].loose ? LOOSE_GRADE : PAVED_GRADE;

/** Distance between segment `i` of the points `a` and segment `j` of `b`, both flat xyz in metres. */
function segmentGap(a: Float64Array, i: number, b: Float64Array, j: number): number {
  const p = 3 * i, q = 3 * j;
  const ux = a[p + 3] - a[p], uy = a[p + 4] - a[p + 1], uz = a[p + 5] - a[p + 2];
  const vx = b[q + 3] - b[q], vy = b[q + 4] - b[q + 1], vz = b[q + 5] - b[q + 2];
  const wx = a[p] - b[q], wy = a[p + 1] - b[q + 1], wz = a[p + 2] - b[q + 2];
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
  const uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
  const clamp = (x: number): number => Math.max(0, Math.min(1, x));
  // Closest points of the two lines, then held within the segments in turn.
  let s = clamp((uv * vw - vv * uw) / (uu * vv - uv * uv || 1));
  const t = clamp((uv * s + vw) / (vv || 1));
  s = clamp((uv * t - uw) / (uu || 1));
  return Math.hypot(wx + s * ux - t * vx, wy + s * uy - t * vy, wz + s * uz - t * vz);
}

export function buildArea(radius: number, area: VectorArea, z: number): AreaRecord {
  const points: Vec3[] = [];
  const o = area.outline;
  // A large island's shore is refined more coarsely, so that a tile can hold it.
  let coarse = 1;
  if (area.island) {
    let around = 0;
    for (let i = 0; i < o.length; i += 3) around += Math.hypot(...o[i].map((x, c) => x - o[(i + 3) % o.length][c])) * radius;
    coarse = Math.max(1, around / (ISLAND_SEGMENTS * AREA_STEP));
  }
  for (let i = 0; i + 2 < o.length; i += 3) refine(radius, o[i], o[i + 1], o[i + 2], o[(i + 3) % o.length], coarse * AREA_STEP, 0, points, coarse * FLATNESS);
  const m = metres(radius, points);
  const bounds = new Float64Array(4);
  sphere(m, 0, points.length - 1, area.bankWidth, bounds, 0);
  const c = unit(bounds[0], bounds[1], bounds[2]);
  const e1 = Math.abs(c[2]) < 0.9 ? unit(-c[1], c[0], 0) : unit(0, -c[2], c[1]);
  const e2: Vec3 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
  return { area, points, z, shore: z, m, bounds, e1, e2 };
}

/** The waters by a stretch of road. */
interface Around {
  readonly rivers: { readonly river: CurveRecord; readonly segments: readonly number[] }[];
  readonly lakes: readonly AreaRecord[];
}

/** What lies under a road: the land as it is and lightly smoothed, and the water. */
interface Bed {
  readonly raw: number[];
  readonly ground: number[];
  readonly water: Waters;
}

/** A road's decks before its heights are known. */
interface Decks extends Spans {
  /** Points near junctions, which stay on the ground. */
  readonly keep: Uint8Array;
  readonly fords: Float64Array;
}

interface Profile {
  readonly z: Float64Array;
  readonly deck?: Uint8Array;
}

/** The level a road holds where it fords water, a little above it; NaN on land and on decks. */
function fords(water: Float64Array, on: Uint8Array): Float64Array {
  const n = water.length;
  const level = water.map((z, i) => (on[i] ? NaN : z));
  // Level across each water, from a point before it to a point after.
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(level[i])) continue;
    let last = i, top = level[i];
    while (last + 1 < n && !Number.isNaN(level[last + 1])) top = Math.max(top, level[++last]);
    const from = Math.max(0, i - 1), to = Math.min(n - 1, last + 1);
    for (let k = from; k <= to; k++) if (!on[k]) level[k] = top + FORD;
    i = to;
  }
  return level;
}

/**
 * The land `ground` cut and filled alike until no steeper than `grade`, with
 * the `fixed` levels kept, and steeper where that would take too much earth.
 */
function between(u: ArrayLike<number>, ground: ArrayLike<number>, fixed: Float64Array, grade: number): Float64Array {
  const n = u.length;
  /** Forward and back: the tightest of the levels as seen along the road at this gradient. */
  const envelope = (from: ArrayLike<number>, sign: 1 | -1): Float64Array => {
    const out = Float64Array.from({ length: n }, (_, i) => (Number.isNaN(from[i]) ? sign * Infinity : from[i]));
    const better = sign > 0 ? Math.min : Math.max;
    for (let i = 1; i < n; i++) out[i] = better(out[i], out[i - 1] + sign * grade * (u[i] - u[i - 1]));
    for (let i = n - 2; i >= 0; i--) out[i] = better(out[i], out[i + 1] + sign * grade * (u[i + 1] - u[i]));
    return out;
  };
  for (let tries = 0; ; tries++) {
    const cut = envelope(ground, 1), filled = envelope(ground, -1);
    const most = envelope(fixed, 1), least = envelope(fixed, -1);
    const z = Float64Array.from({ length: n }, (_, i) => {
      if (!Number.isNaN(fixed[i])) return fixed[i];
      const even = (cut[i] + filled[i]) / 2;
      return least[i] > most[i] ? (least[i] + most[i]) / 2 : Math.max(least[i], Math.min(most[i], even));
    });
    if (tries === 12 || z.every((v, i) => Math.abs(v - ground[i]) <= MAX_EARTHWORK)) return z;
    grade *= 1.3;
  }
}

export class Network {
  /** By the points of a road, for the length of one `solve`. */
  private readonly near = new Map<readonly Vec3[], Around[]>();
  /** By what lies around a road, so for as long as that holds. */
  private readonly beds = new WeakMap<Around[], Bed>();
  private readonly free = new Map<readonly Vec3[], Float64Array>();
  /** By the points of a road, like `free`. */
  private readonly decks = new Map<readonly Vec3[], Decks>();
  readonly nodes = new Map<FeatureId, NodeRecord>();
  readonly curves = new Map<FeatureId, CurveRecord>();
  readonly areas = new Map<FeatureId, AreaRecord>();
  private readonly joined = new Map<FeatureId, Set<FeatureId>>();
  /** Lakes whose surface the last `solve` moved. */
  readonly relevelled = new Set<FeatureId>();

  /** `ground` is the terrain without features; `unpainted` gives the same without paint from the painted height. */
  constructor(
    readonly body: Body,
    private readonly ground: (dir: Vec3) => number,
    private readonly unpainted: (dir: Vec3, height: number) => number = (_, height) => height,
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
  build(curve: VectorCurve, halved?: readonly number[]): CurveRecord {
    const run = this.building(curve, halved);
    let step = run.next();
    while (!step.done) step = run.next();
    return step.value;
  }

  private line(curve: VectorCurve, step: number): Vec3[] {
    const from = this.nodes.get(curve.from)!.position, to = this.nodes.get(curve.to)!.position;
    const control = [from, ...curve.controls, to];
    const points: Vec3[] = [from];
    for (let i = 0; i + 3 < control.length; i += 3) refine(this.body.radius, control[i], control[i + 1], control[i + 2], control[i + 3], step, 0, points);
    return points;
  }

  /** The course of a curve alone: `build` without the ground, for whoever needs no profile. */
  outline(curve: VectorCurve): CurveRecord {
    const none = new Float64Array(0), step = lineStep(curve);
    return { curve, points: this.line(curve, step), u: none, z: none, depth: 0, flow: 0, m: none, ground: none, step, chunks: none, bounds: none, natural: NaN, excess: 0 };
  }

  /** As `build`, pausing every so many samples so that a long curve can spread over frames. */
  *building(curve: VectorCurve, halved?: readonly number[]): Generator<void, CurveRecord> {
    const step = lineStep(curve), line = this.line(curve, step);
    const street = curve.kind === "road" && curve.step !== undefined ? this.halve(line, halved) : undefined;
    const points = street?.points ?? line;
    const m = metres(this.body.radius, points);
    const n = points.length;
    const u = new Float64Array(n);
    for (let i = 1; i < n; i++) u[i] = u[i - 1] + Math.hypot(m[3 * i] - m[3 * i - 3], m[3 * i + 1] - m[3 * i - 2], m[3 * i + 2] - m[3 * i - 1]);

    // Rivers sit a little into the ground so that their banks are mostly terrain.
    const sink = curve.kind === "river" ? 0.8 : 0;
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      raw[i] = (street?.heights?.[i] ?? this.ground(points[i])) - sink;
      if (i % 64 === 63) yield;
    }
    // Where the land beside a river falls away, the water follows it down rather than standing on a dam.
    if (curve.kind === "river") {
      const side = curve.width / 2 + 10;
      // Every few points, which is enough against land forms and spares most samples.
      for (let i = 0; i < n; i += 3) {
        const low = Math.min(this.ground(beside(this.body.radius, points, i, side)), this.ground(beside(this.body.radius, points, i, -side))) + BANK_DROP - sink;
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
    return { curve, points, u, z: new Float64Array(n), depth: channelDepth(curve), flow: 0, m, ground, step, halved: street?.halved, chunks, bounds, natural: NaN, excess: 0 };
  }

  /**
   * Halves a street's pieces where the ground bends under them, so that long
   * pieces still lie on it. With `saved`, the pieces named there are halved
   * whatever the ground is now, as the saved levels belong to those points;
   * else the heights under the points are returned too.
   */
  private halve(line: readonly Vec3[], saved?: readonly number[]): { points: Vec3[]; heights?: number[]; halved: number[] } {
    const again = saved && new Set(saved);
    const height = (p: Vec3): number => (again ? NaN : this.ground(p));
    let last = height(line[0]);
    const points = [line[0]], heights = [last], halved: number[] = [];
    let tried = 0;
    const piece = (a: Vec3, za: number, b: Vec3, zb: number): void => {
      if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * this.body.radius > 2 * SHORTEST) {
        const test = tried++;
        const half = unit(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
        const z = height(half);
        if (again ? again.has(test) : Math.abs(z - (za + zb) / 2) > SAG) {
          halved.push(test);
          piece(a, za, half, z);
          piece(half, z, b, zb);
          return;
        }
      }
      points.push(b);
      heights.push(zb);
    };
    for (let i = 1; i < line.length; i++) {
      const z = height(line[i]);
      piece(line[i - 1], last, line[i], z);
      last = z;
    }
    return { points, heights: again ? undefined : heights, halved };
  }

  /**
   * Gives a river in a cut room for gentle sides: the deeper it lies, the wider
   * the banks over which the terrain comes down to it.
   */
  slope(id: FeatureId): void {
    const c = this.curves.get(id)!;
    const { width, footprintWidth } = c.curve;
    // How far the higher side stands above the water, a little way out.
    const side = width / 2 + SIDE_REACH;
    const cut: number[] = [];
    for (let i = 1; i + 1 < c.points.length; i += 6) {
      if (c.buried?.[i]) continue;
      const left = this.ground(beside(this.body.radius, c.points, i, side)), right = this.ground(beside(this.body.radius, c.points, i, -side));
      cut.push(Math.max(left, right, this.ground(c.points[i])) - c.z[i]);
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
        if (height - this.unpainted(c.points[i], height) < 1) continue;
      }
      any = !!(buried[i] = 1);
    }
    this.curves.set(id, { ...c, buried: any ? buried : undefined });
  }

  /**
   * What lies by each stretch of CHUNK points of a road: river segments, by
   * river, and lakes. A long road would else be tried against all of them.
   */
  private around(c: CurveRecord): Around[] {
    let found = this.near.get(c.points);
    if (found) return found;
    // What is buried under the land is no water to a road.
    const waters = [...this.curves.values()].filter((r) => r.curve.kind === "river");
    const lakes = [...this.areas.values()].filter((a) => !a.area.island && !a.buried);
    found = [];
    const n = c.points.length;
    for (let first = 0; first < n; first += CHUNK) {
      const s = new Float64Array(4);
      // Out to where the widest side of this stretch could end.
      sphere(c.m, first, Math.min(n - 1, first + CHUNK), 2 * MAX_ROAD_SIDE, s, 0);
      const rivers: Around["rivers"] = [];
      for (const r of waters) {
        const b = r.bounds;
        if (Math.hypot(b[0] - s[0], b[1] - s[1], b[2] - s[2]) > b[3] + s[3]) continue;
        const reach = s[3] + r.curve.footprintWidth / 2 + r.step / 2;
        const segments: number[] = [];
        for (let j = 0; j + 1 < r.points.length; j++) {
          if (r.buried?.[j] || r.buried?.[j + 1]) continue;
          const m = r.m, p = 3 * j;
          if (Math.hypot((m[p] + m[p + 3]) / 2 - s[0], (m[p + 1] + m[p + 4]) / 2 - s[1], (m[p + 2] + m[p + 5]) / 2 - s[2]) < reach) segments.push(j);
        }
        if (segments.length > 0) rivers.push({ river: r, segments });
      }
      found.push({ rivers, lakes: lakes.filter(({ bounds: b }) => Math.hypot(b[0] - s[0], b[1] - s[1], b[2] - s[2]) <= b[3] + s[3]) });
    }
    this.near.set(c.points, found);
    return found;
  }

  /** The inland water at each point of a road. */
  private waters(c: CurveRecord): Waters {
    const n = c.points.length;
    const around = this.around(c);
    const level = new Float64Array(n).fill(NaN), width = new Float64Array(n);
    const raise = (i: number, z: number, wide: number): void => {
      if (!(level[i] >= z)) level[i] = z;
      width[i] = Math.max(width[i], wide);
    };
    for (let i = 0; i < n; i++) {
      const { rivers, lakes } = around[Math.floor(i / CHUNK)];
      const p = c.points[i];
      for (const a of lakes) if (insideArea(a, p[0] * this.body.radius, p[1] * this.body.radius, p[2] * this.body.radius)) raise(i, a.z, Infinity);
      if (i + 1 === n) break;
      for (const { river: r, segments } of rivers) {
        const reach = r.curve.width / 2 + 1;
        for (const j of segments) {
          if (segmentGap(c.m, i, r.m, j) >= reach) continue;
          const z = Math.max(r.z[j], r.z[j + 1]);
          raise(i, z, r.curve.width);
          raise(i + 1, z, r.curve.width);
        }
      }
    }
    return { level, width };
  }

  /** The terrain at a point as the rivers around have carved it, which is what a road there meets. */
  private land(p: Vec3, { rivers }: Around): number {
    let h = this.ground(p);
    const at = Float64Array.of(p[0] * this.body.radius, p[1] * this.body.radius, p[2] * this.body.radius, p[0] * this.body.radius, p[1] * this.body.radius, p[2] * this.body.radius);
    for (const { river: r, segments } of rivers) {
      let near = Infinity, z = 0;
      for (const j of segments) {
        const d = segmentGap(at, 0, r.m, j);
        if (d < near) { near = d; z = r.z[j]; }
      }
      const half = r.curve.width / 2;
      const t = Math.max(0, Math.min(1, (near - half) / (r.curve.footprintWidth / 2 - half || 1)));
      if (z < h) h += (z - h) * (1 - t * t * (3 - 2 * t));
    }
    return h;
  }

  /**
   * The land under a road, lightly smoothed, and its fords: what its profile
   * starts from, and what the levels of its junctions are found from too.
   */
  private bed(c: CurveRecord): Bed {
    const around = this.around(c);
    let found = this.beds.get(around);
    if (found) return found;
    const { u } = c;
    const n = u.length;
    const raw = c.points.map((p, i) => this.land(p, around[Math.floor(i / CHUNK)]));
    // Smoothed over a window that shrinks towards the ends.
    const ground = hugs(c.curve) ? raw : raw.map((_, i) => {
      const half = Math.min(ROAD_SMOOTHING, u[i], u[n - 1] - u[i]) + 1e-3;
      let sum = raw[i], count = 1;
      for (let j = i - 1; j >= 0 && u[i] - u[j] <= half; j--, count++) sum += raw[j];
      for (let j = i + 1; j < n && u[j] - u[i] <= half; j++, count++) sum += raw[j];
      return sum / count;
    });
    this.beds.set(around, (found = { raw, ground, water: this.waters(c) }));
    return found;
  }

  /** Where a road is on a deck, and the levels at which it fords the water elsewhere. */
  private spans(c: CurveRecord): Decks {
    let found = this.decks.get(c.points);
    if (found) return found;
    const { u } = c;
    const n = u.length;
    const { raw, water } = this.bed(c);
    const mode = c.curve.profile!.bridges ?? "auto";
    const keep = new Uint8Array(n);
    for (const [node, at] of [[c.curve.from, 0], [c.curve.to, n - 1]] as const) {
      if (this.curvesAt(node).filter((o) => o.curve.kind === "road").length < 3) continue;
      const reach = Math.max(JUNCTION_KEEP, this.landing(c, node));
      for (let i = 0; i < n; i++) if (Math.abs(u[i] - u[at]) < reach) keep[i] = 1;
    }
    let spans: Spans;
    if (mode === "never") spans = { on: new Uint8Array(n), floor: new Float64Array(n).fill(NaN) };
    else spans = overWater(u, water, raw, keep, mode === "always");
    if (mode === "always") for (let i = 0; i < n; i++) spans.on[i] = keep[i] ? 0 : 1;
    else overFords(u, water, spans, keep, gradeOf(c.curve));
    if (mode === "auto") overDips(u, raw, c.curve.width, gradeOf(c.curve), spans.on, keep);
    this.decks.set(c.points, (found = { ...spans, keep, fords: fords(water.level, spans.on) }));
    return found;
  }

  /**
   * A road's profile: the land, cut and filled alike until no steeper than
   * the road may be, then brought to the levels it must keep. `start` and `end`
   * are NaN where the road may end as it comes.
   */
  private grade(c: CurveRecord, start: number, end: number, landing: readonly [number, number] = [0, 0]): Profile {
    const { u } = c;
    const n = u.length;
    const { raw, ground } = this.bed(c);
    const found = this.spans(c);
    const spans: Spans = { on: found.on.slice(), floor: found.floor };
    const fixed = found.fords.slice();
    const grade = gradeOf(c.curve);
    // A road too short to make the climb between its ends beside two landings gives them up.
    const climb = Number.isNaN(start - end) ? 0 : Math.abs(start - end) / grade;
    const room = Math.max(0, u[n - 1] - climb) / (landing[0] > 0 && landing[1] > 0 ? 2 : 1);
    if (!Number.isNaN(start)) {
      // With the first point beyond, or the landing would end a step short.
      const length = Math.min(landing[0], room);
      for (let i = 0; i < n && (i === 0 || u[i - 1] < length); i++) if (Number.isNaN(fixed[i])) fixed[i] = start;
    }
    if (!Number.isNaN(end)) {
      const length = Math.min(landing[1], room);
      for (let i = n - 1; i >= 0 && (i === n - 1 || u[n - 1] - u[i + 1] < length); i--) if (Number.isNaN(fixed[i])) fixed[i] = end;
    }
    if (!spans.on.includes(1)) return { z: between(u, ground, fixed, grade) };
    const line = deckLine(u, raw, ground, spans);
    const z = between(u, line, fixed, grade);
    settle(u, raw, line, spans, fixed, grade, z);
    // All of a section set to "always" stays a deck, on the ground or not.
    if (c.curve.profile!.bridges !== "always") trim(u, raw, z, spans, found.keep);
    return { z, deck: deckSegments(raw, z, spans.on) };
  }

  /**
   * How far from a node `c` stays level: 0 unless other roads meet it there,
   * else to where its junction's paved corners end, so that they meet without
   * a twist.
   */
  private landing(c: CurveRecord, node: FeatureId): number {
    const roads = this.curvesAt(node).filter((o) => o.curve.kind === "road");
    if (roads.length < 3 || hugs(c.curve)) return 0;
    /** The direction a road leaves the node in, flat xyz in metres. */
    const away = ({ curve, m, points }: CurveRecord): number[] => {
      const at = curve.from === node ? 0 : points.length - 1, next = at === 0 ? 1 : at - 1;
      const d = [0, 1, 2].map((k) => m[3 * next + k] - m[3 * at + k]);
      const length = Math.hypot(...d) || 1;
      return d.map((v) => v / length);
    };
    const own = away(c);
    let most = 0;
    for (const other of roads) {
      if (other.curve.id === c.curve.id) continue;
      const d = away(other);
      const angle = Math.acos(Math.max(-1, Math.min(1, own[0] * d[0] + own[1] * d[1] + own[2] * d[2])));
      // A road that carries straight on is this one's own surface.
      if (angle > (150 * Math.PI) / 180) continue;
      // Where planNode in src/roads/plan.ts cuts the arm off.
      const theta = Math.max(SHARPEST, angle);
      const half = c.curve.width / 2, across = other.curve.width / 2;
      most = Math.max(most, (half * Math.cos(theta) + across) / Math.sin(theta) + Math.min(CORNER, half + across) / Math.tan(theta / 2));
    }
    return most;
  }

  /** Widens a road's footprint so that the sides of its cuts and fills slope gently to the ground. */
  bank(id: FeatureId): void {
    const c = this.curves.get(id)!;
    const half = c.curve.width / 2;
    const n = c.points.length;
    const found = new Float64Array(n);
    const around = this.around(c);
    // Sides change slowly enough to be measured at every few points; a street's lie far apart already.
    const stride = hugs(c.curve) ? 1 : BANK_STRIDE;
    for (let i = 0; i < n; i = i === n - 1 ? n : Math.min(n - 1, i + stride)) {
      // A deck shapes no ground.
      if (c.deck?.[i] && (i === 0 || c.deck[i - 1])) {
        found[i] = half + MIN_ROAD_SIDE;
        continue;
      }
      const off = (side: number): number => Math.abs(this.land(beside(this.body.radius, c.points, i, side), around[Math.floor(i / CHUNK)]) - c.z[i]);
      let run = Math.max(MIN_ROAD_SIDE, ROAD_RUN * Math.max(off(0), off(half + MIN_ROAD_SIDE), off(-half - MIN_ROAD_SIDE)));
      // On a side slope the ground where the bank would end may lie further off still.
      const end = half + Math.min(MAX_ROAD_SIDE, run);
      run = Math.max(run, ROAD_RUN * Math.max(off(end), off(-end)));
      found[i] = half + Math.min(MAX_ROAD_SIDE, run);
    }
    // Between those points, the wider of the two sides.
    const banks = found.map((v, i) => v || Math.max(found[i - (i % stride)], found[Math.min(n - 1, i - (i % stride) + stride)]));
    const wide = banks.map((v, i) => Math.max(v, banks[Math.max(0, i - 1)], banks[Math.min(n - 1, i + 1)]));
    // A wide side narrows slowly. Where it stops short instead, the round end of
    // its reach covers ground that the road beside no longer does, and the land
    // breaks into a slit along the edge of the narrow one.
    for (let i = 1; i < n; i++) wide[i] = Math.max(wide[i], wide[i - 1] - BANK_TAPER * (c.u[i] - c.u[i - 1]));
    for (let i = n - 2; i >= 0; i--) wide[i] = Math.max(wide[i], wide[i + 1] - BANK_TAPER * (c.u[i + 1] - c.u[i]));
    this.widen(id, wide);
  }

  /** Gives a road these half footprints, and its bounding spheres room for them. */
  widen(id: FeatureId, banks: Float64Array): void {
    const c = this.curves.get(id)!;
    const n = banks.length;
    const widest = banks.reduce((most, v) => Math.max(most, v), 0);
    const chunks = c.chunks.slice(), bounds = c.bounds.slice();
    for (let k = 0; 4 * k < chunks.length; k++) sphere(c.m, k * CHUNK, Math.min(n - 1, (k + 1) * CHUNK), widest, chunks, 4 * k);
    sphere(c.m, 0, n - 1, widest, bounds, 0);
    this.curves.set(id, { ...c, banks, chunks, bounds });
  }

  /**
   * The rivers whose water `c` comes to at a node: the main river, which is the
   * widest that arrives and the widest that leaves, and the wider ones among the
   * others on its own side. Flow and then id decide between equal widths. None
   * for the main river itself.
   */
  private yieldsTo(c: CurveRecord, node: FeatureId): CurveRecord[] {
    const order = (a: CurveRecord, b: CurveRecord): number => b.curve.width - a.curve.width || b.flow - a.flow || a.curve.id - b.curve.id;
    const rivers = this.curvesAt(node).filter((o) => o.curve.kind === "river");
    const into = rivers.filter((o) => o.curve.to === node).sort(order);
    const out = rivers.filter((o) => o.curve.to !== node).sort(order);
    const [own, across] = c.curve.to === node ? [into, out] : [out, into];
    const rank = own.indexOf(c);
    return rank <= 0 ? [] : [...own.slice(0, rank), ...across.slice(0, 1)];
  }

  /**
   * The level of the `channel` rivers at each point of `c`, counted from its end
   * at `node` out to the farthest point in their channel: Infinity where `c`
   * has left it and will come back. One point more, so that the whole segment
   * over the bank is level. Empty if `c` is one of them.
   */
  private along(c: CurveRecord, node: FeatureId, channel: readonly CurveRecord[]): number[] {
    const levels: number[] = [];
    if (channel.length === 0 || channel.includes(c)) return levels;
    const n = c.points.length;
    const fromStart = c.curve.from === node;
    let level = NaN, inside = true, farthest = -1;
    for (let k = 0; k < n; k++) {
      const at = fromStart ? k : n - 1 - k;
      if (!inside && Math.abs(c.u[at] - c.u[fromStart ? 0 : n - 1]) > REJOIN) break;
      const x = c.m[3 * at], y = c.m[3 * at + 1], z = c.m[3 * at + 2];
      let near = Infinity;
      inside = false;
      for (const { m, z: heights, chunks, curve } of channel) {
        for (let s = 0; 4 * s < chunks.length; s++) {
          // Chunk spheres reach past the channel, so none that matters is skipped.
          if (Math.hypot(chunks[4 * s] - x, chunks[4 * s + 1] - y, chunks[4 * s + 2] - z) > chunks[4 * s + 3]) continue;
          for (let j = s * CHUNK; j < Math.min(heights.length - 1, (s + 1) * CHUNK); j++) {
            const p = 3 * j;
            const ex = m[p + 3] - m[p], ey = m[p + 4] - m[p + 1], ez = m[p + 5] - m[p + 2];
            const t = Math.max(0, Math.min(1, ((x - m[p]) * ex + (y - m[p + 1]) * ey + (z - m[p + 2]) * ez) / (ex * ex + ey * ey + ez * ez || 1)));
            const d = Math.hypot(x - m[p] - t * ex, y - m[p + 1] - t * ey, z - m[p + 2] - t * ez);
            if (d >= near) continue;
            near = d;
            level = heights[j] + (heights[j + 1] - heights[j]) * t;
            inside = d < curve.width / 2;
          }
        }
      }
      // The first point outside a stretch keeps the level, in case it is the last.
      levels.push(inside || k === farthest + 1 ? level : Infinity);
      if (inside) farthest = k;
    }
    levels.length = Math.min(levels.length, farthest + 2);
    return levels;
  }

  private lakeLevel(p: Vec3): number | null {
    for (const a of this.areas.values()) {
      if (!a.area.island && insideArea(a, p[0] * this.body.radius, p[1] * this.body.radius, p[2] * this.body.radius)) return a.z;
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

  /** The level of a node that roads share, near enough to any ford to reach it; NaN where one road ends. */
  private roadLevel(node: NodeRecord): number {
    const roads = this.curvesAt(node.id).filter((c) => c.curve.kind === "road");
    if (node.border) return this.ground(node.position);
    if (roads.length < 2) return NaN;
    let sum = 0, low = -Infinity, high = Infinity;
    for (const c of roads) {
      const last = c.ground.length - 1, at = c.curve.to === node.id ? last : 0;
      // Where the road would come by itself, so that a junction on a hill is no step in its profile.
      let alone = this.free.get(c.points);
      if (!alone) this.free.set(c.points, (alone = this.grade(c, NaN, NaN).z));
      sum += alone[at];
      const grade = gradeOf(c.curve);
      const { floor, fords } = this.spans(c);
      // Room to climb to a deck over water.
      low = Math.max(low, floorAt(c.u, floor, at, grade));
      fords.forEach((level, i) => {
        if (Number.isNaN(level)) return;
        const rise = grade * Math.abs(c.u[i] - c.u[at]);
        low = Math.max(low, level - rise);
        high = Math.min(high, level + rise);
      });
    }
    // A ford too far below, down a wall no road climbs at its gradient, may not
    // drag the junction into a pit: its road takes the hill steeper instead.
    const free = sum / roads.length;
    return Math.max(free - MAX_EARTHWORK, Math.min(free + MAX_EARTHWORK, Math.max(low, Math.min(high, free))));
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
   *
   * A tributary meets the main river the same way: it is down at that river's
   * surface where it enters its channel, and follows it to the node. A river
   * that splits off follows the main one until it has left the channel. Arms
   * that come back into the channel further out stay down from there, and where
   * it is the main river that is higher, it falls to the other's water.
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
    this.near.clear();
    this.free.clear();
    this.decks.clear();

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
      let landing: readonly [number, number] | undefined;
      let deck: Uint8Array | undefined;
      const naturalBefore = old.natural;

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

        // A narrower arm that arrives lower than this river cannot rise to it,
        // so where this one runs in its channel it comes down to that water,
        // and approaches it from upstream as it would a lake.
        for (const other of this.curvesAt(to.id)) {
          // Not yet solved where its natural level is unknown; it queues this one then.
          if (other.curve.to !== to.id || Number.isNaN(other.natural) || !this.yieldsTo(other, to.id).includes(old)) continue;
          // Its level from upstream alone, which no other river's solving moves.
          let low = this.nodes.get(other.curve.from)!.natural;
          const arriving = other.ground.map((h) => (low = Math.max(0, Math.min(low, h))));
          const run = this.along(old, to.id, [{ ...other, z: arriving }]);
          // Every river is in the others' channels at the node itself.
          if (run.length <= 2) continue;
          const entry = n - run.length;
          let top = Infinity, cut = 0;
          for (let i = entry; i < n; i++) {
            if (!Number.isNaN(level[i])) continue;
            const own = z[i];
            z[i] = top = Math.min(top, own, Math.max(endNatural, run[n - 1 - i]));
            if (i === entry) cut = own - top;
          }
          for (let i = entry - 1; i >= 0 && cut > 0 && Number.isNaN(level[i]); i--) {
            cut -= APPROACH_SLOPE * (u[i + 1] - u[i]);
            z[i] -= Math.max(0, cut);
          }
        }

        // The surface of a river it yields to counts as a lake's where this one runs in its channel.
        const beside = this.along(old, to.id, this.yieldsTo(old, to.id));
        const floor = endNatural - this.excess(to);
        let top = Infinity, within = false;
        for (let k = beside.length - 1; k >= 0; k--) {
          const i = n - 1 - k;
          if (Number.isNaN(level[i])) {
            // At the node itself the level is the node's.
            level[i] = z[i] = Math.min(top, z[i], k === 0 ? floor : Math.max(floor, beside[k]));
            if (i === 0) within = true;
          }
          top = Math.min(top, level[i]);
        }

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
        // A tributary short enough to lie in the channel asks all of it from upstream.
        excess = Number.isNaN(level[0]) ? need : within ? Math.max(0, startNatural - z[0]) : 0;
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
        if (within) for (let i = 0; i < n; i++) z[i] = Math.min(z[i], start);

        const leaving = this.along(old, from.id, this.yieldsTo(old, from.id));
        for (let i = 1; i < leaving.length; i++) if (Number.isNaN(level[i])) z[i] = Math.min(z[i], Math.max(end, leaving[i]));
        if (leaving.length > 0) for (let i = 1; i < n; i++) z[i] = Math.min(z[i], z[i - 1]);
      } else {
        landing = [this.landing(old, from.id), this.landing(old, to.id)];
        const profile = this.grade(old, this.roadLevel(from), this.roadLevel(to), landing);
        z.set(profile.z);
        deck = profile.deck;
        start = z[0];
        end = z[n - 1];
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

      this.curves.set(id, { ...old, z, flow, natural, excess, landing, deck });
      if (!river) {
        this.bank(id);
        // A road that joins or turns changes how far the others at its nodes stay level.
        for (const node of [from, to]) {
          for (const other of this.curvesAt(node.id)) {
            if (other.curve.id === id || other.curve.kind !== "road") continue;
            const at = other.curve.from === node.id ? 0 : 1;
            if (Math.abs((other.landing?.[at] ?? 0) - this.landing(other, node.id)) > 1) queue.add(other.curve.id);
          }
        }
      }
      const record = this.curves.get(id)!;
      changed.set(id, record);
      // Roads that cross this river ford it at its new level.
      if (river) {
        this.near.clear();
        this.free.clear();
        this.decks.clear();
        for (const c of this.curves.values()) {
          const a = c.bounds, b = record.bounds;
          if (c.curve.kind === "road" && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < a[3] + b[3]) queue.add(c.curve.id);
        }
      }

      const differs = (a: number, b: number): boolean => !(Math.abs(a - b) < 0.01);
      for (const [node, nodeZ, nodeNatural] of [[from, start, startNatural], [to, end, endNatural]] as const) {
        if (!differs(node.z, nodeZ) && !(river && differs(node.natural, nodeNatural))) continue;
        node.z = nodeZ;
        node.natural = nodeNatural;
        for (const other of this.joined.get(node.id) ?? []) if (other !== id) queue.add(other);
      }
      if (river && differs(old.flow, flow)) {
        // Downstream, and where flow decides which of two equals is the main river.
        for (const c of this.curvesAt(to.id)) {
          if (c.curve.id !== id && (c.curve.from === to.id || c.curve.width === old.curve.width)) queue.add(c.curve.id);
        }
      }
      // Other arms at a node follow this one's surface, or come down to the
      // level it arrives with, and are solved again when either changes.
      const arrives = !Object.is(natural, naturalBefore);
      if (river && (arrives || z.some((v, i) => v !== old.z[i]))) {
        for (const node of [from, to]) {
          for (const c of this.curvesAt(node.id)) {
            if (c.curve.id !== id && c.curve.kind === "river" && (arrives || this.yieldsTo(c, node.id).includes(record))) queue.add(c.curve.id);
          }
        }
      }
      yield;
    }
    return [...changed.values()];
  }

  /** How far out an island's side must reach to meet the bottom, when it stands at `level`. */
  islandBank(area: VectorArea, level: number): number {
    const { points, bounds } = buildArea(this.body.radius, area, level);
    const c = unit(bounds[0], bounds[1], bounds[2]);
    const every = Math.ceil(points.length / 48);
    let bank = MIN_ISLAND_BANK;
    for (let pass = 0; pass < 5; pass++) {
      let low = level;
      for (let i = 0; i < points.length; i += every) {
        const p = points[i];
        const out = unit(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        low = Math.min(low, this.ground(unit(p[0] + (out[0] * bank) / this.body.radius, p[1] + (out[1] * bank) / this.body.radius, p[2] + (out[2] * bank) / this.body.radius)));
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
    const probe = buildArea(this.body.radius, area, 0);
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
    const change = shore.map((h, i) => h - this.unpainted(probe.points[i], h));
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
