/**
 * A town's streets are ordinary roads. This adds them with their junctions, and
 * takes them away again, mending the roads that they had cut.
 */
import type { Vec3 } from "../contracts.ts";
import type { Op } from "../editor/history.ts";
import { apart, closest, joinRoads, samples } from "../roads/join.ts";
import { totalWidth } from "../roads/profile.ts";
import type { FeatureId, PlacedCurve, ResolvedCurve, VectorCurve, VectorFeatures } from "../vector/types.ts";
import type { Plane } from "./plane.ts";
import type { Plan, Point, Town, TownId } from "./types.ts";

/** Calls of `joinRoads`, each of which makes a bounded number of changes. */
const JOIN_CALLS = 20;
/** How far a piece may lie from the road it was cut from and still count as unchanged, metres. */
const SAME = 0.5;
/** How far beyond its outline, or a road as it was, streets and pieces are looked for, metres. */
const AROUND = 1000;

/** The plan's streets as curves to add; node i of the plan is the number -1 - i. */
export function placed(_radius: number, id: TownId, plane: Plane, plan: Plan): PlacedCurve[] {
  const at = ([x, y]: Point): Vec3 => plane.from(x, y);
  return plan.streets.map(({ from, to, controls, profile, step, minor }) => {
    const width = totalWidth(profile);
    return {
      curve: {
        id: 0, kind: "road", from: -1 - from, to: -1 - to, controls: controls.map(at),
        width, footprintWidth: width + 2 * Math.max(6, width / 4), profile, town: id, step, minor,
      },
      start: at(plan.nodes[from]!),
      end: at(plan.nodes[to]!),
    };
  });
}

/** A curve with the positions of its ends, to be put back from. */
const withEnds = (features: VectorFeatures, curve: VectorCurve): PlacedCurve =>
  ({ curve, start: features.node(curve.from)!.position, end: features.node(curve.to)!.position });

/** `swapCurves` as a step that has been applied. */
function swap(features: VectorFeatures, remove: readonly VectorCurve[], add: readonly PlacedCurve[]) {
  const removed = remove.map((c) => withEnds(features, c));
  const made = features.swapCurves(remove.map((c) => c.id), add);
  const op: Op = { type: "swap", removed, added: made.map((c) => withEnds(features, c)) };
  return { op, made };
}

/** Adds the plan's streets and joins them to the roads that are there; `cuts` are those roads as they were. */
export function addStreets(radius: number, features: VectorFeatures, id: TownId, plane: Plane, plan: Plan): { ops: Op[]; cuts: PlacedCurve[] } {
  const ops: Op[] = [];
  const cuts: PlacedCurve[] = [];
  if (plan.streets.length === 0) return { ops, cuts };
  const { op, made } = swap(features, [], placed(radius, id, plane, plan));
  ops.push(op);
  const streets = new Map(made.map((c) => [c.id, c]));
  /** Curves that the joining itself made, which are no road as it was. */
  const pieces = new Set<FeatureId>();
  for (let call = 0; call < JOIN_CALLS; call++) {
    const steps = joinRoads(radius, features, [...streets.values()], id);
    if (steps.length === 0) break;
    for (const step of steps) {
      ops.push(step);
      const { type, curve, start, end } = step;
      if (type === "addCurve") {
        pieces.add(curve.id);
        if (curve.town === id) streets.set(curve.id, curve);
      } else {
        streets.delete(curve.id);
        if (curve.town === undefined && !pieces.has(curve.id)) cuts.push({ curve, start, end });
      }
    }
  }
  return { ops, cuts };
}

/** Whole curves around `centre` that come within `AROUND` of all of `points`. */
function around(radius: number, features: VectorFeatures, centre: Vec3, points: readonly Vec3[]): readonly ResolvedCurve[] {
  const reach = points.reduce((most, p) => Math.max(most, apart(radius, centre, p)), 0);
  return features.curvesNear({ centre, radius: reach + AROUND });
}

/** Whether two roads are across the same. */
const alike = (a: VectorCurve, b: VectorCurve): boolean =>
  a.width === b.width && a.footprintWidth === b.footprintWidth && JSON.stringify(a.profile) === JSON.stringify(b.profile);

/**
 * The pieces that together still are `original`, from its start to its end
 * through nodes that nothing else joins, or null if it has been changed.
 */
function chainOf(radius: number, features: VectorFeatures, original: PlacedCurve, pieces: ReadonlyMap<FeatureId, ResolvedCurve>): ResolvedCurve[] | null {
  const { curve, start, end } = original;
  const at = (node: FeatureId, p: Vec3): boolean => apart(radius, features.node(node)!.position, p) < SAME;
  const line = samples(radius, [start, ...curve.controls, end]);
  for (const first of pieces.values()) {
    if (!alike(first.curve, curve) || !at(first.curve.from, start)) continue;
    const chain = [first];
    let last = first;
    while (!at(last.curve.to, end) && chain.length < pieces.size) {
      const arms = features.curvesAt(last.curve.to);
      const next = arms.length === 2 ? pieces.get(arms.find((c) => c.curve.id !== last.curve.id)!.curve.id) : undefined;
      if (!next || next.curve.from !== last.curve.to || !alike(next.curve, curve)) break;
      chain.push((last = next));
    }
    if (at(last.curve.to, end) && chain.every((c) => c.points.every((p) => closest(radius, line, p).distance <= SAME))) return chain;
  }
  return null;
}

/** One curve out of two that meet at `node`, which becomes a joint; it runs as `a` does. */
function joined(a: PlacedCurve, b: PlacedCurve, node: FeatureId, joint: Vec3): PlacedCurve {
  const after = a.curve.to === node;
  // Turned round, should it run the other way.
  const other = (after ? b.curve.from : b.curve.to) === node ? b : {
    curve: { ...b.curve, from: b.curve.to, to: b.curve.from, controls: [...b.curve.controls].reverse() },
    start: b.end,
    end: b.start,
  };
  const [first, second] = after ? [a, other] : [other, a];
  return {
    curve: { ...a.curve, from: first.curve.from, to: second.curve.to, controls: [...first.curve.controls, joint, ...second.curve.controls] },
    start: first.start,
    end: second.end,
  };
}

/** Puts back what is left of the roads that the town cut, once its streets are gone. */
function mend(radius: number, features: VectorFeatures, town: Town): Op[] {
  /** Pieces the town cut that are still there. */
  const cut = new Map<FeatureId, ResolvedCurve>();
  const gather = (centre: Vec3, points: readonly Vec3[]): void => {
    for (const c of around(radius, features, centre, points)) {
      if (c.curve.cut === town.id && c.curve.town === undefined) cut.set(c.curve.id, c);
    }
  };
  gather(town.origin, town.outline);
  for (const { curve, start, end } of town.cuts) gather(start, [...curve.controls, end]);
  if (cut.size === 0) return [];
  const remove = [...cut.values()].map((c) => c.curve);

  const add: PlacedCurve[] = [];
  for (const original of town.cuts) {
    const chain = chainOf(radius, features, original, cut);
    if (!chain) continue;
    for (const c of chain) cut.delete(c.curve.id);
    const { curve, start, end } = original;
    add.push({ curve: { ...curve, from: chain[0]!.curve.from, to: chain[chain.length - 1]!.curve.to }, start, end });
  }

  // The rest is no longer as it was: what only the town's streets had parted becomes one again.
  const rest = [...cut.values()].map((c) => {
    const { cut: _, ...curve } = c.curve;
    return withEnds(features, curve);
  });
  for (const node of new Set(rest.flatMap((c) => [c.curve.from, c.curve.to]))) {
    if (features.curvesAt(node).length !== 2) continue;
    const [a, b, more] = rest.filter((c) => c.curve.from === node || c.curve.to === node);
    if (!a || !b || more || !alike(a.curve, b.curve)) continue;
    rest.splice(rest.indexOf(b), 1);
    rest[rest.indexOf(a)] = joined(a, b, node, features.node(node)!.position);
  }
  return [swap(features, remove, [...add, ...rest]).op];
}

/** Removes the town's streets and mends the roads they had cut. */
export function removeStreets(radius: number, features: VectorFeatures, town: Town): Op[] {
  const streets = around(radius, features, town.origin, town.outline).filter((c) => c.curve.town === town.id).map((c) => c.curve);
  const ops: Op[] = streets.length > 0 ? [swap(features, streets, []).op] : [];
  ops.push(...mend(radius, features, town));
  return ops;
}
