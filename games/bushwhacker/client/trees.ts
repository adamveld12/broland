/**
 * Trees are solid to the planes: the wing and fuselage against each trunk, taken
 * as a cylinder up to the tree's height.
 */
import type { Vec3 } from "../../../src/contracts.ts";
import type { Tree } from "../../../src/plants/index.ts";
import type { Simulators } from "../../../src/sim/index.ts";
import type { PlaneState, Pose } from "./flight.ts";

type Line = readonly [Vec3, Vec3];

/** Half the thickness of the wing, and the least of the fuselage, metres. */
const WING = 0.15, FUSELAGE = 0.6;
/** The most a part moves between two tests, metres: less than the wing and the thinnest trunk are wide. */
const STRIDE = 0.2;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const between = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The wing, tip to tip, then the fuselage, tail to nose, in surface axes. */
function lines({ position, forward, right, up, state }: Pose): Line[] {
  const at = ([f, r, u]: PlaneState["p"]["points"][number]["fru"]): Vec3 =>
    [0, 1, 2].map((c) => position[c] + forward[c] * f + right[c] * r + up[c] * u) as unknown as Vec3;
  const point = (name: string) => state.p.points.find((p) => p.name === name)!.fru;
  // The nose is as far ahead as the foremost probe, and level with the origin.
  const nose = Math.max(...state.p.points.map((p) => p.fru[0]));
  return [[at(point("LTip")), at(point("RTip"))], [at(point("stabilizer")), at([nose, 0, 0])]];
}

/** Whether a line comes within `radius` metres of the tree's axis, below its top. */
function touches([a, b]: Line, { point, height }: Tree, radius: number): boolean {
  const k = 1 / Math.hypot(...point);
  const up: Vec3 = [point[0] * k, point[1] * k, point[2] * k];
  const da = minus(a, point), db = minus(b, point);
  const za = dot(da, up), zb = dot(db, up);
  if (za > height && zb > height) return false;
  // The share of the line that is below the top.
  const low = za > height ? (za - height) / (za - zb) : 0;
  const high = zb > height ? (height - za) / (zb - za) : 1;
  // The nearest of it to the axis, seen from above.
  const flat: Vec3 = [da[0] - up[0] * za, da[1] - up[1] * za, da[2] - up[2] * za];
  const rise = zb - za;
  const along: Vec3 = [db[0] - da[0] - up[0] * rise, db[1] - da[1] - up[1] * rise, db[2] - da[2] - up[2] * rise];
  const length = dot(along, along);
  const t = Math.min(high, Math.max(low, length ? -dot(flat, along) / length : 0));
  return Math.hypot(flat[0] + along[0] * t, flat[1] + along[1] * t, flat[2] + along[2] * t) <= radius;
}

/** Crashes a plane that flies or rolls into a tree, as the kit crashes one that strikes the ground. */
export function treeStrikes(sim: Pick<Simulators, "trees">): { check(pose: Pose): void; clear(): void } {
  /** Where the lines and the plane were a step ago. */
  let last: { lines: Line[]; position: Vec3 } | null = null;
  return {
    check(pose) {
      const { state, position } = pose;
      if (state.crashed) return;
      const now = lines(pose);
      const from = last ?? { lines: now, position };
      last = { lines: now, position };
      const travel = Math.max(...now.flatMap((line, i) => line.map((end, j) => Math.hypot(...minus(end, from.lines[i][j])))));
      const reach = Math.max(...now.flatMap((line) => line.map((end) => Math.hypot(...minus(end, position)))));
      // And some for the width of a trunk.
      const trees = sim.trees(position, reach + 3 + Math.hypot(...minus(position, from.position))).filter((tree) => tree.trunk > 0);
      if (!trees.length) return;
      // The belly is as far below the origin as the fuselage is thick.
      const thickness = [WING, Math.max(FUSELAGE, -state.p.points.find((p) => p.name === "belly")!.fru[2])];
      const count = Math.max(1, Math.ceil(travel / STRIDE));
      for (let step = 1; step <= count; step++) {
        const swept = now.map(([a, b], i): Line => [between(from.lines[i][0], a, step / count), between(from.lines[i][1], b, step / count)]);
        if (!trees.some((tree) => swept.some((line, i) => touches(line, tree, tree.trunk + thickness[i])))) continue;
        state.status = "Tree strike";
        state.crashed = true;
        state.rpm = 0;
        return;
      }
    },
    clear: () => void (last = null),
  };
}
