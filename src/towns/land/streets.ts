/** The network of streets and roads as a graph, in which nothing crosses without a node. */
import { totalWidth, type RoadProfile } from "../../roads/profile.ts";
import type { Point, Road, Street as PlanStreet } from "../types.ts";
import {
  angleBetween, Boxes, BUCKET, clamp, distanceToSegment, meet, project, radiusOf, reaches, thin, type Box,
} from "./geometry.ts";
import { isJump, type Grid } from "./grid.ts";
import { spline, split } from "./spline.ts";

/** Room between a building and the edge of a roadway. */
export const VERGE = 1.5;

/** Whether a new street of this half width may run from a to b without coming near any of `boxes`. */
export const clearOf = (boxes: Boxes) => (ax: number, ay: number, bx: number, by: number, half: number): boolean =>
  !boxes.some(Math.min(ax, bx) - half - VERGE, Math.min(ay, by) - half - VERGE, Math.max(ax, bx) + half + VERGE, Math.max(ay, by) + half + VERGE,
    (b) => reaches(b, ax, ay, bx, by, half + VERGE));

export interface Node {
  readonly x: number;
  readonly y: number;
}

export interface Street {
  readonly from: Node;
  readonly to: Node;
  /** Bezier points as x, y pairs. */
  readonly curve: readonly number[];
  readonly profile: RoadProfile;
}

/** A street, or a road that was there, as a line of short straight pieces. */
export class Line {
  /** Metres along the line to each point. */
  readonly s: number[] = [0];
  gone = false;
  /** Nodes made on a road that was there. */
  readonly nodes: Node[] = [];

  constructor(
    /** x, y pairs. */
    readonly points: readonly number[],
    /** Pieces from the start of the curve to each point. */
    private readonly u: readonly number[],
    readonly half: number,
    readonly street: Street | null,
  ) {
    for (let i = 1; i < points.length / 2; i++) {
      const dx = points[2 * i]! - points[2 * i - 2]!, dy = points[2 * i + 1]! - points[2 * i - 1]!;
      this.s.push(this.s[i - 1]! + Math.sqrt(dx * dx + dy * dy));
    }
  }

  static of(street: Street): Line {
    const c = street.curve;
    const points = [c[0]!, c[1]!], u = [0];
    for (let piece = 0; 6 * piece + 2 < c.length; piece++) {
      const k = 6 * piece;
      const dx = c[k + 6]! - c[k]!, dy = c[k + 7]! - c[k + 1]!;
      const steps = Math.max(2, Math.ceil(Math.sqrt(dx * dx + dy * dy) / 4));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, m = 1 - t;
        const a = m * m * m, b = 3 * m * m * t, d = 3 * m * t * t, e = t * t * t;
        points.push(a * c[k]! + b * c[k + 2]! + d * c[k + 4]! + e * c[k + 6]!, a * c[k + 1]! + b * c[k + 3]! + d * c[k + 5]! + e * c[k + 7]!);
        u.push(piece + t);
      }
    }
    return new Line(points, u, totalWidth(street.profile) / 2, street);
  }

  get length(): number {
    return this.s[this.s.length - 1]!;
  }

  private index(s: number): number {
    let low = 0, high = this.s.length - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.s[mid]! <= s) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** The point `s` metres along, the unit direction there, and the curve's parameter. */
  at(s: number): { x: number; y: number; tx: number; ty: number; u: number } {
    const i = this.index(s), p = this.points;
    const ax = p[2 * i]!, ay = p[2 * i + 1]!, dx = p[2 * i + 2]! - ax, dy = p[2 * i + 3]! - ay;
    const l = this.s[i + 1]! - this.s[i]! || 1;
    const t = clamp((s - this.s[i]!) / l);
    return { x: ax + dx * t, y: ay + dy * t, tx: dx / l, ty: dy / l, u: this.u[i]! + (this.u[i + 1]! - this.u[i]!) * t };
  }

  /** Whether its piece `i` comes nearer than `room` to a box, edge of the roadway counted. */
  reaches(b: Box, i: number, room: number): boolean {
    const p = this.points;
    return reaches(b, p[2 * i]!, p[2 * i + 1]!, p[2 * i + 2]!, p[2 * i + 3]!, this.half + room);
  }
}

/** One straight piece of a line. */
interface Segment {
  readonly line: Line;
  readonly i: number;
  stamp: number;
}

/** Least distance between two nodes, least length of a street, and least angle between two arms. */
const NODE_GAP = 15;
const SHORTEST = 12;
const ARMS = (30 * Math.PI) / 180;

/** A way to a street or road that was found good but not yet made. */
export interface Proposal {
  readonly line: Line;
  readonly profile: RoadProfile;
  /** Where it starts, if at a node that is there. */
  readonly start: Node | null;
  readonly end: Node | { readonly line: Line; readonly s: number };
}

export class Network {
  readonly nodes: Node[] = [];
  readonly lines: Line[] = [];
  private readonly buckets = new Map<number, Segment[]>();
  private stamp = 0;

  constructor(private readonly grid: Grid, roads: readonly Road[]) {
    for (const road of roads) {
      const points: number[] = [];
      for (let i = 0; i < road.points.length; i++) {
        const [x, y] = road.points[i]!;
        const last = road.points[i - 1];
        if (last) {
          const steps = Math.ceil(Math.sqrt((x - last[0]) ** 2 + (y - last[1]) ** 2) / 16);
          for (let k = 1; k < steps; k++) points.push(last[0] + ((x - last[0]) * k) / steps, last[1] + ((y - last[1]) * k) / steps);
        }
        points.push(x, y);
      }
      if (points.length >= 4) this.index(new Line(points, points.filter((_, i) => i % 2 === 0), road.width / 2, null));
    }
  }

  /** The new streets and the nodes at their ends, as a plan has them. */
  plan(): { nodes: Point[]; streets: PlanStreet[] } {
    const nodes: Point[] = [];
    const numbers = new Map<Node, number>();
    const number = (node: Node): number => {
      let n = numbers.get(node);
      if (n === undefined) {
        n = nodes.push([node.x, node.y]) - 1;
        numbers.set(node, n);
      }
      return n;
    };
    const streets: PlanStreet[] = [];
    for (const { street, gone } of this.lines) {
      if (!street || gone) continue;
      const { curve } = street;
      const controls: Point[] = [];
      for (let k = 2; k < curve.length - 2; k += 2) controls.push([curve[k]!, curve[k + 1]!]);
      streets.push({ from: number(street.from), to: number(street.to), controls, profile: street.profile });
    }
    return { nodes, streets };
  }

  private index(line: Line): void {
    this.lines.push(line);
    const p = line.points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i]!, ay = p[i + 1]!, bx = p[i + 2]!, by = p[i + 3]!;
      this.grid.near(ax, ay, bx, by);
      const segment: Segment = { line, i: i / 2, stamp: 0 };
      for (let x = Math.floor(Math.min(ax, bx) / BUCKET); x <= Math.floor(Math.max(ax, bx) / BUCKET); x++) {
        for (let y = Math.floor(Math.min(ay, by) / BUCKET); y <= Math.floor(Math.max(ay, by) / BUCKET); y++) {
          const key = x * 65536 + y;
          const bucket = this.buckets.get(key);
          if (bucket) bucket.push(segment);
          else this.buckets.set(key, [segment]);
        }
      }
    }
  }

  /** Calls `visit` once for every piece that may touch the box, until it returns true. */
  some(left: number, low: number, right: number, high: number, visit: (line: Line, i: number) => boolean): boolean {
    const stamp = ++this.stamp;
    for (let x = Math.floor(left / BUCKET); x <= Math.floor(right / BUCKET); x++) {
      for (let y = Math.floor(low / BUCKET); y <= Math.floor(high / BUCKET); y++) {
        for (const segment of this.buckets.get(x * 65536 + y) ?? []) {
          if (segment.stamp === stamp || segment.line.gone) continue;
          segment.stamp = stamp;
          if (visit(segment.line, segment.i)) return true;
        }
      }
    }
    return false;
  }

  /** Whether a street or road comes nearer than `room` to a box. */
  touches(b: Box, room: number): boolean {
    const r = radiusOf(b) + room + 12;
    return this.some(b.x - r, b.y - r, b.x + r, b.y + r, (line, i) => line.reaches(b, i, room));
  }

  /** Whether a point is nearer than `room` to the roadway of a street or road. */
  nearby(x: number, y: number, room: number): boolean {
    const r = room + 12;
    return this.some(x - r, y - r, x + r, y + r, (line, i) => {
      const p = line.points;
      return distanceToSegment(x, y, p[2 * i]!, p[2 * i + 1]!, p[2 * i + 2]!, p[2 * i + 3]!) < line.half + room;
    });
  }

  /** The nearest point of any line within `reach`: the line, how far along it, and the distance. */
  nearest(x: number, y: number, reach: number): { line: Line; s: number; d: number } | null {
    let best: { line: Line; s: number; d: number } | null = null;
    this.some(x - reach, y - reach, x + reach, y + reach, (line, i) => {
      const p = line.points;
      const ax = p[2 * i]!, ay = p[2 * i + 1]!, dx = p[2 * i + 2]! - ax, dy = p[2 * i + 3]! - ay;
      const t = project(x, y, ax, ay, ax + dx, ay + dy);
      const d = Math.sqrt((x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2);
      if (d <= reach && (!best || d < best.d)) best = { line, s: line.s[i]! + (line.s[i + 1]! - line.s[i]!) * t, d };
      return false;
    });
    return best;
  }

  /** The first place a to b meets a line, skipping places that `skip` passes over. */
  private crossing(ax: number, ay: number, bx: number, by: number, skip: (x: number, y: number) => boolean): { line: Line; s: number; t: number } | null {
    let best: { line: Line; s: number; t: number } | null = null;
    this.some(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (line, i) => {
      const p = line.points;
      const cx = p[2 * i]!, cy = p[2 * i + 1]!, dx = p[2 * i + 2]!, dy = p[2 * i + 3]!;
      const t = meet(ax, ay, bx, by, cx, cy, dx, dy);
      if (t < 0 || (best && t >= best.t)) return false;
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      if (!skip(x, y)) best = { line, s: line.s[i]! + Math.sqrt((x - cx) ** 2 + (y - cy) ** 2), t };
      return false;
    });
    return best;
  }

  /** The directions in which streets and roads leave a node. */
  private arms(node: Node): number[] {
    const out: number[] = [];
    for (const line of this.lines) {
      if (line.gone) continue;
      const street = line.street;
      if (!street) {
        if (!line.nodes.includes(node)) continue;
        const near = this.along(line, node);
        const { tx, ty } = line.at(near);
        out.push(Math.atan2(ty, tx), Math.atan2(-ty, -tx));
        continue;
      }
      const c = street.curve, n = c.length;
      if (street.from === node) out.push(Math.atan2(c[3]! - node.y, c[2]! - node.x));
      if (street.to === node) out.push(Math.atan2(c[n - 3]! - node.y, c[n - 4]! - node.x));
    }
    return out;
  }

  /** How far along a line a node on it is. */
  along(line: Line, node: Node): number {
    if (line.street) return line.street.from === node ? 0 : line.length;
    let best = 0, distance = Infinity;
    for (let i = 0; i < line.s.length; i++) {
      const d = (line.points[2 * i]! - node.x) ** 2 + (line.points[2 * i + 1]! - node.y) ** 2;
      if (d < distance) {
        distance = d;
        best = line.s[i]!;
      }
    }
    // Between two points of the line.
    for (const s of [best - 8, best + 8]) {
      const a = line.at(best), b = line.at(s);
      const t = ((node.x - a.x) * (b.x - a.x) + (node.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1);
      if (t > 0 && t <= 1) return best + (s - best) * t;
    }
    return best;
  }

  private clearOfArms(angle: number, arms: readonly number[]): boolean {
    return arms.every((arm) => angleBetween(angle, arm) >= ARMS);
  }

  /** The points of a way thinned part by part, so that both ends of each crossing of water stay. */
  private thinned(raw: readonly Point[], jumps: ReadonlySet<Point>): Point[] {
    const grid = this.grid;
    const wet = (a: Point, b: Point): boolean => {
      const length = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
      for (let d = 4; d < length; d += 4) {
        const x = a[0] + ((b[0] - a[0]) * d) / length, y = a[1] + ((b[1] - a[1]) * d) / length;
        const c = grid.at(x, y);
        if (grid.wetAt(x, y) || (c >= 0 && grid.blocked[c] === 1)) return true;
      }
      return false;
    };
    const joints: Point[] = [raw[0]!];
    let from = 0;
    for (let i = 1; i < raw.length; i++) {
      const crossing = jumps.has(raw[i - 1]!);
      if (!crossing && !jumps.has(raw[i]!) && i < raw.length - 1) continue;
      if (crossing) joints.push(raw[i]!);
      else joints.push(...thin(raw.slice(from, i + 1), 3, wet).slice(1));
      from = i;
    }
    return joints;
  }

  /** The cell middles of a way, and those from which it crosses water. */
  private points(way: readonly number[]): { points: Point[]; jumps: Set<Point> } {
    const grid = this.grid;
    const points: Point[] = way.map((c) => [grid.x(c), grid.y(c)]);
    const jumps = new Set<Point>();
    for (let i = 1; i < way.length; i++) if (isJump(grid, way[i - 1]!, way[i]!)) jumps.add(points[i - 1]!);
    return { points, jumps };
  }

  /** A street with two free ends, `from` and `to`, along a way: the first one of a town. */
  track(way: readonly number[], from: Point, to: Point, profile: RoadProfile): void {
    const { points, jumps } = this.points(way);
    const curve = spline(this.thinned([from, ...points, to], jumps));
    this.add(curve, this.node(from[0], from[1]), this.node(to[0], to[1]), profile);
  }

  /**
   * Makes a street of the cells of a way, ending where it first meets a street
   * or road. `goal` is the point on one that the way heads for. `start` is a
   * node the way leaves from; without one it begins with a free end. `free`
   * tells whether a piece of street of this half width hits no building.
   */
  propose(
    way: readonly number[],
    goal: Point,
    start: Node | null,
    profile: RoadProfile,
    free: (ax: number, ay: number, bx: number, by: number, half: number) => boolean,
  ): Proposal | null {
    const { points, jumps } = this.points(way);
    if (start) {
      const from: Point = [start.x, start.y];
      if (jumps.delete(points[0]!)) jumps.add(from);
      points[0] = from;
    }
    // A little past the goal, so that the line there is surely met.
    const last = points[points.length - 1]!;
    const dx = goal[0] - last[0], dy = goal[1] - last[1], l = Math.sqrt(dx * dx + dy * dy);
    if (l > 0.1) points.push([goal[0] + (dx / l) * 1.5, goal[1] + (dy / l) * 1.5]);

    const nearStart = (x: number, y: number): boolean => start !== null && (x - start.x) ** 2 + (y - start.y) ** 2 < 16;
    let hit: { line: Line; s: number; t: number } | null = null;
    let end = 1;
    for (; end < points.length; end++) {
      const a = points[end - 1]!, b = points[end]!;
      hit = this.crossing(a[0], a[1], b[0], b[1], nearStart);
      if (hit) break;
    }
    if (!hit) {
      // Heading for the end of a line, the way can pass it without crossing.
      const at = this.nearest(goal[0], goal[1], 0.5);
      if (!at) return null;
      hit = { line: at.line, s: at.s, t: 1 };
      end = points.length - 1;
    }
    const m = hit.line.at(hit.s);
    const joints = this.thinned([...points.slice(0, end), [m.x, m.y]], jumps);

    // Where it meets: there, or a little along the line if the angle is too sharp.
    for (const offset of [0, 10, -10, 20, -20, 30, -30]) {
      const s = hit.s + offset;
      if (s < 0 || s > hit.line.length) continue;
      let target: Proposal["end"] = { line: hit.line, s };
      let p: { x: number; y: number } = hit.line.at(s);
      const node = this.nodes.find((n) => (n.x - p.x) ** 2 + (n.y - p.y) ** 2 < NODE_GAP * NODE_GAP);
      if (node) {
        const street = hit.line.street;
        if (node === start || !(street ? street.from === node || street.to === node : hit.line.nodes.includes(node))) continue;
        target = node;
        p = node;
      }
      const kept = joints.slice(0, -1);
      while (kept.length > 1 && (kept[kept.length - 1]![0] - p.x) ** 2 + (kept[kept.length - 1]![1] - p.y) ** 2 < 100) kept.pop();
      kept.push([p.x, p.y]);
      const curve = spline(kept);
      const a: Node = start ?? { x: curve[0]!, y: curve[1]! };
      const b: Node = "x" in target ? target : { x: p.x, y: p.y };
      const line = Line.of({ from: a, to: b, curve, profile });
      if (line.length < SHORTEST) continue;
      const n = curve.length;
      const angle = Math.atan2(curve[n - 3]! - p.y, curve[n - 4]! - p.x);
      let arms: number[];
      if ("x" in target) arms = this.arms(target);
      else {
        const { tx, ty } = target.line.at(target.s);
        arms = [Math.atan2(ty, tx), Math.atan2(-ty, -tx)];
      }
      if (!this.clearOfArms(angle, arms)) continue;
      if (start && !this.clearOfArms(Math.atan2(curve[3]! - start.y, curve[2]! - start.x), this.arms(start))) continue;
      if (this.sound(line, b, start, free)) return { line, profile, start, end: target };
    }
    return null;
  }

  /** Whether a new street crosses nothing on its way, stays in the town and hits no building. */
  private sound(line: Line, end: Node, start: Node | null, free: (ax: number, ay: number, bx: number, by: number, half: number) => boolean): boolean {
    const atEnds = (x: number, y: number): boolean =>
      (x - end.x) ** 2 + (y - end.y) ** 2 < 4 || (start !== null && (x - start.x) ** 2 + (y - start.y) ** 2 < 16);
    const q = line.points;
    for (let i = 0; i + 3 < q.length; i += 2) {
      const ax = q[i]!, ay = q[i + 1]!, bx = q[i + 2]!, by = q[i + 3]!;
      if (this.crossing(ax, ay, bx, by, atEnds) || !free(ax, ay, bx, by, line.half)) return false;
      if (!atEnds(bx, by) && !this.grid.within(bx, by)) return false;
    }
    return true;
  }

  /** A new street between two nodes. */
  add(curve: readonly number[], from: Node, to: Node, profile: RoadProfile): Line {
    const line = Line.of({ from, to, curve, profile });
    this.index(line);
    return line;
  }

  node(x: number, y: number): Node {
    const node = { x, y };
    this.nodes.push(node);
    return node;
  }

  /** Makes what was proposed, splitting the street it meets; returns the new street's line. */
  commit(proposal: Proposal): Line {
    const { line, profile, start, end } = proposal;
    const curve = line.street!.curve;
    let to: Node;
    if ("x" in end) to = end;
    else {
      to = this.node(curve[curve.length - 2]!, curve[curve.length - 1]!);
      const old = end.line.street;
      if (!old) end.line.nodes.push(to);
      else {
        const [a, b] = split(old.curve, end.line.at(end.s).u);
        // Exactly the same point, so that the three streets share it.
        a.splice(a.length - 2, 2, to.x, to.y);
        b.splice(0, 2, to.x, to.y);
        end.line.gone = true;
        this.add(a, old.from, to, old.profile);
        this.add(b, to, old.to, old.profile);
      }
    }
    return this.add(curve, start ?? this.node(curve[0]!, curve[1]!), to, profile);
  }
}
