/**
 * Automatic junctions: a road that ends on another, or crosses it, is split
 * there so that all arms share a node, which the network puts at one height.
 */
import { type Vec3 } from "../contracts.ts";
import { bezier, pieceCount, shifted, split } from "../editor/spline.ts";
import type { Op } from "../editor/history.ts";
import { normalize } from "../nav/math.ts";
import type { TownId } from "../towns/types.ts";
import type { FeatureId, VectorCurve, VectorFeatures } from "../vector/types.ts";

/** One change, in the order made, in the form of the editor's history. */
export type JoinStep = Extract<Op, { type: "addCurve" | "removeCurve" }>;

/** A cut this close to a joint, metres, is made at the joint: beside it would leave a piece of no length. */
const AT_JOINT = 1;

/** A point of a curve's spline. */
interface Sample {
  readonly p: Vec3;
  readonly piece: number;
  readonly t: number;
}

export const apart = (radius: number, a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * radius;

function controlsOf(features: VectorFeatures, c: VectorCurve): Vec3[] {
  return [features.node(c.from)!.position, ...c.controls, features.node(c.to)!.position];
}

export function samples(radius: number, points: readonly Vec3[]): Sample[] {
  const out: Sample[] = [];
  for (let piece = 0; piece < pieceCount(points, false); piece++) {
    let length = 0;
    for (let i = 3 * piece; i < 3 * piece + 3; i++) length += apart(radius, points[i], points[i + 1]);
    const steps = Math.max(8, Math.min(512, Math.ceil(length / 2)));
    for (let i = piece === 0 ? 0 : 1; i <= steps; i++) out.push({ p: bezier(points, piece, i / steps), piece, t: i / steps });
  }
  return out;
}

/** The point `f` of the way from a to b, in the spline's own parameter. */
function between(a: Sample, b: Sample, f: number): Sample {
  const from = a.piece === b.piece ? a.t : 0;
  return { p: normalize([0, 1, 2].map((k) => a.p[k] + (b.p[k] - a.p[k]) * f) as [number, number, number]), piece: b.piece, t: from + (b.t - from) * f };
}

export function closest(radius: number, line: readonly Sample[], p: Vec3): { at: Sample; distance: number } {
  let at = line[0], distance = apart(radius, p, at.p);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const d = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]];
    const f = Math.max(0, Math.min(1, ((p[0] - a.p[0]) * d[0] + (p[1] - a.p[1]) * d[1] + (p[2] - a.p[2]) * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1)));
    const here = between(a, b, f);
    const away = apart(radius, p, here.p);
    if (away < distance) { at = here; distance = away; }
  }
  return { at, distance };
}

/** Segments of a line per box. */
const BLOCK = 32;

/** A box in unit coordinates. */
interface Box {
  readonly low: readonly number[];
  readonly high: readonly number[];
}

/** The samples of a curve, with a box around all of them and one around each block of its segments. */
interface Line {
  readonly curve: VectorCurve;
  readonly samples: readonly Sample[];
  readonly box: Box;
  readonly blocks: readonly Box[];
}

function boxOf(samples: readonly Sample[]): Box {
  const low = [1, 1, 1], high = [-1, -1, -1];
  for (const { p } of samples) {
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], p[k]);
      high[k] = Math.max(high[k], p[k]);
    }
  }
  return { low, high };
}

/** Whether two boxes come within `gap` metres of each other. */
const overlap = (radius: number, a: Box, b: Box, gap = 1): boolean => a.low.every((v, k) => v <= b.high[k] + gap / radius && a.high[k] >= b.low[k] - gap / radius);

/** The first place along `a` where it crosses `b`. */
function crossing(radius: number, a: Line, b: Line, skip: (p: Vec3, i: number, j: number) => boolean): { a: Sample; b: Sample; i: number; j: number } | null {
  const sa = a.samples, sb = b.samples;
  const up = sa[sa.length >> 1].p;
  const e1 = normalize(Math.abs(up[2]) < 0.9 ? [-up[1], up[0], 0] : [0, -up[2], up[1]]);
  const e2: Vec3 = [up[1] * e1[2] - up[2] * e1[1], up[2] * e1[0] - up[0] * e1[2], up[0] * e1[1] - up[1] * e1[0]];
  const flat = (s: Sample): [number, number] => [
    (s.p[0] * e1[0] + s.p[1] * e1[1] + s.p[2] * e1[2]) * radius,
    (s.p[0] * e2[0] + s.p[1] * e2[1] + s.p[2] * e2[2]) * radius,
  ];
  const pa = sa.map(flat), pb = sb.map(flat);
  for (let m = 0; m < a.blocks.length; m++) {
    const near = b.blocks.flatMap((box, n) => (overlap(radius, a.blocks[m], box) ? [n] : []));
    if (near.length === 0) continue;
    for (let i = m * BLOCK + 1; i <= Math.min(sa.length - 1, (m + 1) * BLOCK); i++) {
      const [x, y] = pa[i - 1], dx = pa[i][0] - x, dy = pa[i][1] - y;
      for (const n of near) {
        for (let j = n * BLOCK + 1; j <= Math.min(sb.length - 1, (n + 1) * BLOCK); j++) {
          const [u, v] = pb[j - 1], ex = pb[j][0] - u, ey = pb[j][1] - v;
          const det = dx * ey - dy * ex;
          if (det === 0) continue;
          const f = ((u - x) * ey - (v - y) * ex) / det, g = ((u - x) * dy - (v - y) * dx) / det;
          if (f < 0 || f > 1 || g < 0 || g > 1) continue;
          const found = { a: between(sa[i - 1], sa[i], f), b: between(sb[j - 1], sb[j], g), i, j };
          if (!skip(found.a.p, i, j)) return found;
        }
      }
    }
  }
  return null;
}

/** Puts `parts` where the curve with this id is, if it is one of `mine`. */
function replace(mine: VectorCurve[], id: FeatureId, ...parts: (VectorCurve | null)[]): void {
  const k = mine.findIndex((c) => c.id === id);
  if (k >= 0) mine.splice(k, 1, ...parts.filter((c) => c !== null));
}

class Joiner {
  readonly steps: JoinStep[] = [];
  /** By curve id: a curve never changes its course, only gives way to others. */
  private readonly lines = new Map<FeatureId, Line>();
  /** Curves that do not cross themselves. */
  private readonly simple = new Set<FeatureId>();
  /** Curves that needed no junction, which are not looked at again: hundreds of streets would else be, for every junction made. */
  private readonly clean = new Set<FeatureId>();

  /** `mark` is the town whose streets are being joined, noted on the pieces of other roads. */
  constructor(private readonly radius: number, private readonly features: VectorFeatures, private readonly mark?: TownId) {}

  private record(type: JoinStep["type"], curve: VectorCurve): void {
    this.steps.push({ type, curve, start: this.features.node(curve.from)!.position, end: this.features.node(curve.to)!.position });
  }

  private add(curve: Omit<VectorCurve, "id">): VectorCurve {
    const piece = this.mark === undefined || curve.town !== undefined ? curve : { ...curve, cut: this.mark };
    const added = { ...piece, id: this.features.addCurve(piece) };
    this.record("addCurve", added);
    return added;
  }

  private remove(curve: VectorCurve): void {
    this.record("removeCurve", curve);
    this.features.remove(curve.id);
  }

  private line(curve: VectorCurve): Line {
    let line = this.lines.get(curve.id);
    if (!line) {
      const found = samples(this.radius, controlsOf(this.features, curve));
      const blocks: Box[] = [];
      for (let i = 0; i + 1 < found.length; i += BLOCK) blocks.push(boxOf(found.slice(i, i + BLOCK + 1)));
      this.lines.set(curve.id, (line = { curve, samples: found, box: boxOf(found), blocks }));
    }
    return line;
  }

  /** The end node of `curve` within `reach` of `p`. */
  private endNear(curve: VectorCurve, p: Vec3, reach: number): FeatureId | null {
    for (const node of [curve.from, curve.to]) if (apart(this.radius, this.features.node(node)!.position, p) < reach) return node;
    return null;
  }

  private roadsAt(node: FeatureId): VectorCurve[] {
    return this.features.curvesAt(node).map((c) => c.curve).filter((c) => c.kind === "road");
  }

  /** Splits a curve at a sample and puts its two halves through `node`. */
  private cut(curve: VectorCurve, at: Sample, node: FeatureId): VectorCurve[] {
    const points = controlsOf(this.features, curve);
    const near = 3 * (at.piece + Math.round(at.t));
    const existing = near > 0 && near < points.length - 1 && apart(this.radius, points[near]!, at.p) < AT_JOINT;
    const out = existing ? points : split(points, at.piece, Math.max(0.001, Math.min(0.999, at.t)));
    const joint = existing ? near : 3 * at.piece + 3;
    const p = this.features.node(node)!.position;
    const first = out.slice(1, joint), second = out.slice(joint + 1, -1);
    first[first.length - 1] = shifted(first[first.length - 1], out[joint], p);
    second[0] = shifted(second[0], out[joint], p);
    const { id: _, ...data } = curve;
    const halves = [this.add({ ...data, to: node, controls: first }), this.add({ ...data, from: node, controls: second })];
    this.remove(curve);
    return halves;
  }

  /** Moves every road at `node` to `into`; one that would be a short loop there goes. */
  private merge(node: FeatureId, into: FeatureId, mine: VectorCurve[]): void {
    for (const old of this.roadsAt(node)) {
      let curve: VectorCurve | null = old;
      const controls = old.controls.slice();
      const from = old.from === node ? into : old.from, to = old.to === node ? into : old.to;
      const at = this.features.node(node)!.position, p = this.features.node(into)!.position;
      if (old.from === node) controls[0] = shifted(controls[0], at, p);
      if (old.to === node) controls[controls.length - 1] = shifted(controls[controls.length - 1], at, p);
      const line = this.line(old).samples;
      let length = 0;
      for (let i = 1; i < line.length; i++) length += apart(this.radius, line[i - 1].p, line[i].p);
      if (from === to && length < 4 * old.width) curve = null;
      else {
        const { id: _, ...data } = old;
        curve = this.add({ ...data, from, to, controls });
      }
      this.remove(old);
      // A road that is not looked at itself has moved, maybe across one that was.
      if (!mine.some((c) => c.id === old.id)) this.clean.clear();
      replace(mine, old.id, curve);
    }
  }

  /** The other roads that come near enough to `line` to join it. */
  private others(line: Line): Line[] {
    const { curve } = line;
    const points = controlsOf(this.features, curve);
    const centre = points[points.length >> 1];
    const radius = Math.max(...points.map((p) => apart(this.radius, p, centre))) + 100;
    return this.features.curvesNear({ centre, radius }).map((c) => c.curve)
      .filter((c) => c.kind === "road" && c.id !== curve.id).map((c) => this.line(c))
      .filter((o) => overlap(this.radius, line.box, o.box, (curve.width + o.curve.width) / 2 + 1));
  }

  /** Makes one junction of `mine`; returns false when none is left to make. */
  join(mine: VectorCurve[]): boolean {
    for (const curve of mine) {
      if (this.clean.has(curve.id)) continue;
      const line = this.line(curve);
      const others = this.others(line);

      // A section that only doubles another road between the same nodes.
      for (const other of others) {
        const { from, to, width } = other.curve;
        if (!((from === curve.from && to === curve.to) || (from === curve.to && to === curve.from))) continue;
        if (line.samples.some((s) => closest(this.radius, other.samples, s.p).distance > (curve.width + width) / 2)) continue;
        this.remove(curve);
        replace(mine, curve.id);
        return true;
      }

      // Across itself: cut between the two passes, which then cross as two roads.
      if (!this.simple.has(curve.id)) {
        const along = [0];
        for (let i = 1; i < line.samples.length; i++) along.push(along[i - 1] + apart(this.radius, line.samples[i - 1].p, line.samples[i].p));
        const total = along[along.length - 1];
        const own = crossing(this.radius, line, line, (_, i, j) => j <= i + 1 || along[j] - along[i] < 2 * curve.width
          || (curve.from === curve.to && total - (along[j] - along[i]) < 2 * curve.width));
        if (own) {
          const middle = line.samples[(own.i + own.j) >> 1];
          replace(mine, curve.id, ...this.cut(curve, middle, this.features.addNode(middle.p)));
          return true;
        }
        this.simple.add(curve.id);
      }

      // An end that stops on another road, or a junction dropped beside one.
      for (const node of [curve.from, curve.to]) {
        const attached = this.roadsAt(node);
        const p = this.features.node(node)!.position;
        for (const other of others) {
          if (attached.some((c) => c.id === other.curve.id)) continue;
          const reach = (curve.width + other.curve.width) / 2;
          const near = closest(this.radius, other.samples, p);
          if (near.distance > reach) continue;
          const target = this.endNear(other.curve, near.at.p, reach);
          if (target !== null) this.merge(node, target, mine);
          else {
            // A junction stays where it is; a lone end goes to the road.
            const through = attached.length > 1 ? node : this.features.addNode(near.at.p);
            replace(mine, other.curve.id, ...this.cut(other.curve, near.at, through));
            if (through !== node) this.merge(node, through, mine);
          }
          return true;
        }
      }

      for (const other of others) {
        const reach = (curve.width + other.curve.width) / 2;
        const shared = [curve.from, curve.to].filter((n) => n === other.curve.from || n === other.curve.to).map((n) => this.features.node(n)!.position);
        const found = crossing(this.radius, line, other, (p) => shared.some((q) => apart(this.radius, p, q) < 2 * reach));
        if (!found) continue;
        const atEnd = this.endNear(curve, found.a.p, reach), atOther = this.endNear(other.curve, found.b.p, reach);
        // Two ends that all but touch.
        if (atEnd !== null && atOther !== null) {
          if (atEnd === atOther) continue;
          this.merge(atEnd, atOther, mine);
          return true;
        }
        const node = atOther ?? atEnd ?? this.features.addNode(found.a.p);
        if (atOther === null) replace(mine, other.curve.id, ...this.cut(other.curve, found.b, node));
        if (atEnd === null) replace(mine, curve.id, ...this.cut(curve, found.a, node));
        return true;
      }
      this.clean.add(curve.id);
    }
    return false;
  }
}

/**
 * Call after roads are drawn or moved, with all of them at once: joining one may
 * replace the others. Returns what changed, empty if nothing meets them; curve
 * ids of split roads are replaced by those of their parts. With `cut`, parts of
 * roads that are no town's streets are marked as cut by that town.
 */
export function joinRoads(radius: number, features: VectorFeatures, curves: readonly VectorCurve[], cut?: TownId): JoinStep[] {
  const joiner = new Joiner(radius, features, cut);
  const mine = curves.filter((c) => c.kind === "road");
  // Bounded, should the geometry never settle.
  for (let i = 0; i < 64 && joiner.join(mine); i++);
  return joiner.steps;
}
