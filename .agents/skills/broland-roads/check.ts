// Usage: mise exec -- bun .agents/skills/broland-roads/check.ts <world.planet>...
//
// Reads saved worlds and lists the faults of their roads: roads that touch without
// sharing a node, ends that stop just short of a road, arms of a junction at different
// heights, and steps in a road. Exits with 1 if there is any. Changes no file.
import type { Vec3 } from "../../../src/contracts.ts";
import { HOME } from "../../../src/bodies/home.ts";
import { PaintStore } from "../../../src/paint/store.ts";
import { paintSection } from "../../../src/paint/section.ts";
import { closest, joinRoads, samples } from "../../../src/roads/join.ts";
import { Vectors } from "../../../src/vector/index.ts";
import { featureSection } from "../../../src/vector/section.ts";
import { decode } from "../../../src/world/file.ts";

/** Steeper than any road is meant to be: the engine's limits are 10 % paved, 15 % loose and 18 % in towns. */
const STEEP = 0.2;
/** Metres past a road's edge within which an end was probably meant to meet it. */
const SHORT = 15;
/** Metres between the heights of a junction's arms. */
const GAP = 0.05;

// The vector features start a worker for rivers, which the build names in a global.
Object.assign(globalThis, {
  VECTOR_WORKER_URL: new URL("../../../src/vector/worker.ts", import.meta.url).href,
  location: { origin: "null" },
});

const place = ([x, y, z]: Vec3): string =>
  `lat ${((Math.asin(z / Math.hypot(x, y, z)) * 180) / Math.PI).toFixed(5)}, lon ${((Math.atan2(y, x) * 180) / Math.PI).toFixed(5)}`;

let faults = 0;
const fault = (text: string): void => {
  faults++;
  console.log(`  FAULT ${text}`);
};

const files = process.argv.slice(2);
if (files.length === 0) throw new Error("which .planet file?");
for (const file of files) {
  const { planets } = await decode(Bun.file(file));
  for (const { seed, sections } of planets) {
    const saved = sections.get("features");
    const body = HOME.bodies.find((b) => b.body.seed === seed)?.body;
    if (!body) throw new Error(`${file}: no planet has the seed ${seed}`);
    if (!saved) throw new Error(`${file}: no roads in it`);
    const paint = new PaintStore(), vectors = new Vectors(body, paint);
    const painted = sections.get("paint");
    if (painted) await paintSection(body.radius, paint).load(painted);
    await featureSection(vectors).load(saved);

    const roads = vectors.edits().curves.filter((c) => c.curve.kind === "road");
    if (roads.length === 0) throw new Error(`${file}: no roads in it`);
    console.log(`${file}, ${body.name}: ${roads.length} road sections`);
    const lines = roads.map(({ curve }) =>
      samples(body.radius, [vectors.node(curve.from)!.position, ...curve.controls, vectors.node(curve.to)!.position]));

    const ends = new Map<number, { height: number; road: number }[]>();
    roads.forEach(({ curve, u, z }, road) => {
      for (const [node, height] of [[curve.from, z[0]], [curve.to, z[z.length - 1]]] as const) {
        ends.set(node, [...(ends.get(node) ?? []), { height, road }]);
      }
      let steepest = 0, where = 0;
      for (let i = 1; i < u.length; i++) {
        const grade = u[i] > u[i - 1] ? Math.abs(z[i] - z[i - 1]) / (u[i] - u[i - 1]) : 0;
        if (grade > steepest) { steepest = grade; where = i; }
      }
      if (steepest > STEEP) {
        fault(`road ${curve.id} has a step of ${(100 * steepest).toFixed(0)} % at ${u[where].toFixed(0)} of ${u[u.length - 1].toFixed(0)} m, ` +
          `after ${place(vectors.node(curve.from)!.position)}: too short a climb between two fixed heights?`);
      }
    });

    for (const [node, arms] of ends) {
      const at = vectors.node(node)!.position;
      const heights = arms.map((a) => a.height);
      const gap = Math.max(...heights) - Math.min(...heights);
      if (gap > GAP) fault(`the ${arms.length} arms at ${place(at)} are ${gap.toFixed(2)} m apart in height`);
      if (arms.length > 1) continue;
      const own = roads[arms[0].road].curve;
      lines.forEach((line, i) => {
        const other = roads[i].curve;
        if (other.id === own.id) return;
        const away = closest(body.radius, line, at).distance - (own.width + other.width) / 2;
        if (away > 0 && away < SHORT) fault(`road ${own.id} ends ${away.toFixed(1)} m short of road ${other.id}, at ${place(at)}`);
      });
    }

    // Joined roads need no more joining, so whatever this does was left undone. It comes last, as it changes the roads.
    const joints = new Set<string>();
    const known = new Set(ends.keys());
    const before = lines.length;
    for (let round = 0; round < 32; round++) {
      const steps = joinRoads(body.radius, vectors, vectors.edits().curves.map((c) => c.curve));
      if (steps.length === 0) break;
      for (const { type, curve } of steps) {
        if (type !== "addCurve") continue;
        for (const node of [curve.from, curve.to]) {
          const position = vectors.node(node)?.position;
          if (position && (!known.has(node) || (ends.get(node)!.length < vectors.curvesAt(node).length))) joints.add(place(position));
        }
      }
    }
    for (const at of joints) fault(`roads touch without a junction at ${at}`);
    const after = vectors.edits().curves.filter((c) => c.curve.kind === "road").length;
    if (joints.size === 0 && after !== before) fault(`joinRoads still changes this world: ${before} sections become ${after}`);
  }
}
console.log(faults === 0 ? "no faults" : `${faults} faults`);
process.exit(faults === 0 ? 0 : 1);
