/**
 * The layout of roads on the sea-level sphere, without heights: each curve as a
 * smooth path, and at each node how its arms meet (junction, fork or taper).
 */
import { bezier, pieceCount } from "../editor/spline.ts";
import { addScaled, cross, dot, normalize, sub, type MVec3 } from "../nav/math.ts";
import type { ResolvedCurve, VectorFeatures } from "../vector/types.ts";
import { crossOf, halfOf, SURFACE, type Cross, type RoadProfile } from "./profile.ts";

/** Longest step of a path, metres, and largest turn per step, radians. */
const STEP = 3;
const TURN = 0.04;
/** Arms closer than this angle make a fork rather than a junction. */
const FORK = (25 * Math.PI) / 180;
/** Radius of a junction's corners, metres. */
const CORNER = 6;
/** Separation of the edges, metres, at which a gore ends. */
const GORE = 3;

/** A point of a path: position in metres, unit tangent, distance from the start. */
export interface Frame {
  readonly p: MVec3;
  readonly d: MVec3;
  readonly s: number;
}

export const rightOf = (f: Frame): MVec3 => normalize(cross(f.d, f.p));

export interface Path {
  /** Of the body it lies on. */
  readonly radius: number;
  readonly curve: ResolvedCurve;
  readonly profile: RoadProfile;
  readonly cross: Cross;
  readonly frames: readonly Frame[];
  readonly length: number;
}

export function buildPath(radius: number, features: VectorFeatures, curve: ResolvedCurve): Path {
  const { from, to, controls } = curve.curve;
  const points = [features.node(from)!.position, ...controls, features.node(to)!.position];
  const found: MVec3[] = [];
  const at = (piece: number, t: number): MVec3 => {
    const d = bezier(points, piece, t);
    return [d[0] * radius, d[1] * radius, d[2] * radius];
  };
  const refine = (piece: number, t0: number, a: MVec3, t1: number, b: MVec3, depth: number): void => {
    const t = (t0 + t1) / 2;
    const m = at(piece, t);
    const u = normalize(sub(m, a)), v = normalize(sub(b, m));
    if (depth < 2 || (depth < 14 && (Math.hypot(...sub(b, a)) > STEP || dot(u, v) < Math.cos(TURN)))) {
      refine(piece, t0, a, t, m, depth + 1);
      refine(piece, t, m, t1, b, depth + 1);
    } else {
      found.push(b);
    }
  };
  for (let piece = 0; piece < pieceCount(points, false); piece++) {
    const a = at(piece, 0);
    if (piece === 0) found.push(a);
    refine(piece, 0, a, 1, at(piece, 1), 0);
  }
  let s = 0;
  const frames = found.map((p, i): Frame => {
    if (i > 0) s += Math.hypot(...sub(p, found[i - 1]));
    return { p, d: normalize(sub(found[Math.min(i + 1, found.length - 1)], found[Math.max(i - 1, 0)])), s };
  });
  const profile = curve.curve.profile!;
  return { radius, curve, profile, cross: crossOf(profile), frames, length: s };
}

/** The path at distance `s`, extended straight past its ends. */
export function frameAt(path: Path, s: number): Frame {
  const f = path.frames;
  if (s <= 0) return { p: addScaled(f[0].p, f[0].d, s), d: f[0].d, s };
  const last = f[f.length - 1];
  if (s >= path.length) return { p: addScaled(last.p, last.d, s - path.length), d: last.d, s };
  let lo = 0, hi = f.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (f[mid].s > s) hi = mid;
    else lo = mid;
  }
  const t = (s - f[lo].s) / (f[hi].s - f[lo].s || 1);
  return { p: addScaled(f[lo].p, sub(f[hi].p, f[lo].p), t), d: normalize(addScaled(f[lo].d, sub(f[hi].d, f[lo].d), t)), s };
}

/** What a node asks of one end of a path. */
export interface End {
  /** Metres cut off at this end. */
  trim: number;
  /** Metres drawn past this end. */
  extend: number;
  /** A stop line across the lanes that run into this end. */
  stop: boolean;
  /** Higher covers lower where arms overlap. */
  rank: number;
  /** Over `length` metres the cross-section turns into `to`. */
  taper?: { length: number; to: Cross };
  /** The edge on this side (1 right, -1 left, seen along the curve) is a merge line between these distances. */
  open?: { side: 1 | -1; from: number; length: number };
}

/** A vertex on a junction's outline; `edge` marks the segment to the next one as a roadside. */
export interface Outline {
  readonly p: MVec3;
  readonly edge: boolean;
  /** Set on a mouth, so that it takes the very height of the arm's mesh. */
  readonly mouth: boolean;
  /** Of the arm whose roadside passes here, so that edge lines meet the arms'. */
  readonly shoulder: number;
}

export interface Arm {
  readonly path: Path;
  readonly atStart: boolean;
}

export interface NodePlan {
  /** Of the body it lies on. */
  readonly radius: number;
  /** By arm, in the order given. */
  readonly ends: readonly End[];
  readonly centre: MVec3;
  /** Empty without a junction surface. */
  readonly outline: readonly Outline[];
  /** The profile that the junction is surfaced with. */
  readonly profile: RoadProfile;
  /** Pairs across a painted wedge between two arms of a fork. */
  readonly gore: readonly [MVec3, MVec3][];
}

/** Offsets across the road from the path, metres, of the mesh's columns; the outer ones fray. */
export function columns(half: number, count: number, out: number[]): number[] {
  for (let i = 0; i < count; i++) out[i] = (half + 0.4) * ((2 * i) / (count - 1) - 1);
  return out;
}

export const columnCount = (half: number): number => Math.max(3, Math.ceil(half / 1.5) + 1);

const lanes = (p: RoadProfile): number => p.forward + p.backward;

export function planNode(radius: number, centre: MVec3, arms: readonly Arm[]): NodePlan {
  const n = arms.length;
  const up = normalize(centre);
  const ends: End[] = arms.map(() => ({ trim: 0, extend: 0, stop: false, rank: 0 }));
  const halves = arms.map((a) => halfOf(a.path.cross));
  const widest = arms.reduce((best, a, i) => (halves[i] > halves[best] ? i : best), 0);
  const plan: NodePlan = { radius, ends, centre, outline: [], profile: arms[widest].path.profile, gore: [] };
  if (n < 2) return plan;
  const reach = arms.map((a) => Math.min(a.path.length, 60));
  /** The frame `s` metres out along an arm, facing away from the node. */
  const out = (i: number, s: number): Frame => {
    const { path, atStart } = arms[i];
    const f = frameAt(path, atStart ? s : path.length - s);
    return atStart ? f : { p: f.p, d: [-f.d[0], -f.d[1], -f.d[2]], s: f.s };
  };
  // The direction a few metres out, which a last short bend cannot mislead.
  const away = arms.map((_, i) => normalize(sub(out(i, Math.min(reach[i], 4)).p, centre)));
  const angle = (i: number, j: number): number => Math.acos(Math.max(-1, Math.min(1, dot(away[i], away[j]))));

  if (n === 2 && angle(0, 1) > (150 * Math.PI) / 180) {
    const wide = halves[0] >= halves[1] ? 0 : 1, narrow = 1 - wide;
    const a = arms[wide], b = arms[narrow];
    const c = b.path.cross;
    // The same way round as the wide one, or its mirror image.
    const to = a.atStart !== b.atStart ? { ...c } : { ...c, right: c.left, left: c.right };
    const change = Math.abs(a.path.cross.right - to.right) + Math.abs(a.path.cross.left - to.left) + 2 * (halves[wide] - halves[narrow]);
    if (change > 0.1) ends[wide].taper = { length: Math.min(a.path.length * 0.6, Math.max(12, Math.min(90, 8 * change))), to };
    ends[wide].rank = 1;
    return plan;
  }

  if (n === 3) {
    for (let t = 0; t < 3; t++) {
      const a = (t + 1) % 3, b = (t + 2) % 3;
      if (angle(a, b) >= FORK) continue;
      // The branch is the narrower, or else the one that turns off more.
      const branch = halves[a] < halves[b] - 0.1 ? a : halves[b] < halves[a] - 0.1 ? b : angle(t, a) > angle(t, b) ? b : a;
      return fork(plan, arms, halves, t, branch === a ? b : a, branch, out, up);
    }
  }

  // A junction: order the arms about the node, cut each back far enough for
  // the corners, and join the mouths with curves.
  const east = normalize(cross([0, 0, 1], up)), north = cross(up, east);
  const bearing = away.map((d) => Math.atan2(dot(d, north), dot(d, east)));
  const order = arms.map((_, i) => i).sort((i, j) => bearing[i] - bearing[j]);
  const gap = order.map((i, k) => (bearing[order[(k + 1) % n]] - bearing[i] + 2 * Math.PI) % (2 * Math.PI));
  for (let k = 0; k < n; k++) {
    const i = order[k], j = order[(k + 1) % n], theta = gap[k];
    ends[i].trim = Math.max(ends[i].trim, 1);
    if (theta > Math.PI - 0.2) continue;
    const corner = Math.min(CORNER, halves[i] + halves[j]) / Math.tan(theta / 2);
    const sin = Math.sin(theta), cos = Math.cos(theta);
    ends[i].trim = Math.max(ends[i].trim, (halves[i] * cos + halves[j]) / sin + corner);
    ends[j].trim = Math.max(ends[j].trim, (halves[j] * cos + halves[i]) / sin + corner);
  }
  ends.forEach((end, i) => { end.trim = Math.min(end.trim, 0.45 * arms[i].path.length); });

  if (n > 2) {
    // The through road is the straightest of the biggest pair; the rest stop for it.
    let major = [0, 1], best = -Infinity;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const size = Math.min(lanes(arms[i].path.profile) * 100 + halves[i], lanes(arms[j].path.profile) * 100 + halves[j]);
        const score = size + angle(i, j) / 10;
        if (score > best) { best = score; major = [i, j]; }
      }
    }
    ends.forEach((end, i) => {
      const { surface } = arms[i].path.profile;
      end.stop = !major.includes(i) && !SURFACE[surface].loose && surface !== "cobbles";
    });
  }

  const outline: Outline[] = [];
  const mouth = (i: number): { left: MVec3; right: MVec3; d: MVec3; points: MVec3[]; shoulder: number } => {
    const f = out(i, ends[i].trim);
    // Seen from the node outwards; the columns run along the curve's own right.
    const right = normalize(cross(f.d, f.p));
    // The arm's own columns, but no wider than its pavement: beyond it the arm only frays.
    const points = columns(halves[i], columnCount(halves[i]), []).map((x) => addScaled(f.p, right, Math.max(-halves[i], Math.min(halves[i], x))));
    return { left: points[0], right: points[points.length - 1], d: f.d, points, shoulder: arms[i].path.cross.shoulder };
  };
  const mouths = order.map(mouth);
  for (let k = 0; k < n; k++) {
    const m = mouths[k], next = mouths[(k + 1) % n];
    // Counterclockwise: from this mouth's right side to its left.
    for (let i = m.points.length - 1; i > 0; i--) outline.push({ p: m.points[i], edge: false, mouth: true, shoulder: m.shoulder });
    const a = m.left, b = next.right;
    // Where the two roadsides would meet, which bends the corner.
    const normal = cross(m.d, next.d);
    const det = dot(normal, up);
    const t = det === 0 ? 0 : dot(cross(sub(b, a), next.d), up) / det;
    const u = det === 0 ? 0 : dot(cross(sub(b, a), m.d), up) / det;
    const bend = gap[k] < Math.PI - 0.2 && t < 0 && u < 0 ? addScaled(a, m.d, t) : addScaled(a, sub(b, a), 0.5);
    // The long corners of sharp angles take more steps, or the ground between them is missed.
    const steps = Math.max(10, Math.ceil((Math.hypot(...sub(bend, a)) + Math.hypot(...sub(b, bend))) / 3));
    outline.push({ p: a, edge: true, mouth: true, shoulder: m.shoulder });
    for (let i = 1; i < steps; i++) {
      const f = i / steps, g = 1 - f;
      outline.push({
        p: [0, 1, 2].map((c) => g * g * a[c] + 2 * g * f * bend[c] + f * f * b[c]) as MVec3,
        edge: true, mouth: false, shoulder: g * m.shoulder + f * next.shoulder,
      });
    }
    outline.push({ p: b, edge: false, mouth: true, shoulder: next.shoulder });
  }
  return { ...plan, outline };
}

/** Arms run to the node and overlap; the edge between main and branch opens, and a gore fills the wedge beyond. */
function fork(
  plan: NodePlan, arms: readonly Arm[], halves: readonly number[], trunk: number, main: number, branch: number,
  out: (i: number, s: number) => Frame, up: MVec3,
): NodePlan {
  const ends = plan.ends as End[];
  ends[main].rank = 2;
  ends[trunk].rank = 2;
  ends[branch].rank = 1;
  ends[branch].extend = 0.5 * halves[branch] + 0.5;
  // Which side of the main arm, seen from the node, the branch leaves on: 1 right.
  const probe = Math.min(20, arms[main].path.length, arms[branch].path.length);
  const m = out(main, probe);
  const side = dot(sub(out(branch, probe).p, m.p), normalize(cross(m.d, up))) > 0 ? 1 : -1;
  const limit = Math.min(arms[main].path.length, arms[branch].path.length, 600);
  let nose = limit;
  // Where the branch's edge has come clear of the main's, which until then covers it.
  let opening = limit;
  const lanesOf = (i: number): number => halves[i] - arms[i].path.cross.shoulder;
  const gore: [MVec3, MVec3][] = [];
  for (let s = 2; s <= limit; s += 2) {
    const a = out(main, s), b = out(branch, s);
    const right = normalize(cross(a.d, up));
    const lateral = dot(sub(b.p, a.p), right) * side;
    if (opening === limit && lateral + lanesOf(branch) - lanesOf(main) > 0.5) opening = s;
    // The wedge starts at the main's lanes, over the shoulder that opened.
    const gap = lateral - lanesOf(main) - halves[branch];
    if (gap < 0) continue;
    if (nose === limit) nose = s;
    const back = normalize(cross(b.d, up));
    gore.push([addScaled(a.p, right, side * lanesOf(main)), addScaled(b.p, back, -side * halves[branch])]);
    if (gap > GORE + arms[main].path.cross.shoulder) break;
  }
  ends[main].open = { side: (arms[main].atStart ? side : -side) as 1 | -1, from: opening, length: nose };
  return { ...plan, gore };
}
