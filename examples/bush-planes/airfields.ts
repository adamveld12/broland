/**
 * Makes airfields.planet, the game's world, from airfields.json with the
 * engine's own editor code: a road with a straight grade for each runway, the
 * snow strips levelled, the trees painted away along the approaches, and fair weather.
 *
 *   bun examples/bush-planes/airfields.ts
 */
import { HOME as SYSTEM, TERRA } from "../../src/bodies/home.ts";
import type { Vec3 } from "../../src/contracts.ts";
import { Frames } from "../../src/nav/frames.ts";
import { quatFromBasis } from "../../src/nav/math.ts";
import { paintSection } from "../../src/paint/section.ts";
import { PaintStore } from "../../src/paint/store.ts";
import { Stroke } from "../../src/paint/stroke.ts";
import { HOME } from "../../src/planet/biomes.ts";
import { CpuHeightField } from "../../src/planet/terrain.ts";
import { PRESETS, type RoadProfile } from "../../src/roads/profile.ts";
import { Vectors } from "../../src/vector/index.ts";
import type { CurveRecord, NodeRecord } from "../../src/vector/network.ts";
import { featureSection } from "../../src/vector/section.ts";
import { FIRST_USER_ID } from "../../src/vector/types.ts";
import { encode } from "../../src/world/file.ts";
import airfields from "./airfields.json";
import { along, WORLD_NAME, type Airfield } from "./airfields-shared.ts";

// The vector features load rivers in a worker, which the build names in a global. It
// starts as one of the page's own: files have the origin "null".
Object.assign(globalThis, { VECTOR_WORKER_URL: new URL("../../src/vector/worker.ts", import.meta.url).href, location: { origin: "null" } });

/** Steepest grade given to a runway. */
const GRADE = 0.015;
/** Metres beyond each end of a runway that stay free of trees. */
const APPROACH = 350;

const paint = new PaintStore();
const vectors = new Vectors(TERRA, paint);
const natural = new CpuHeightField(TERRA);
const network = vectors.scratch();
const nodes: NodeRecord[] = [];
const curves: CurveRecord[] = [];
let id = FIRST_USER_ID;

const profileOf = (field: Airfield): RoadProfile => {
  if (field.surface === "asphalt") {
    return {
      ...PRESETS["Two-lane"],
      laneWidth: field.width / 2,
      centre: { colour: "white", pattern: "dashed", width: 0.4 },
      edge: { colour: "white", pattern: "solid", width: 0.6 },
      rails: "none",
    };
  }
  return field.surface === "gravel"
    ? { ...PRESETS["Gravel road"], laneWidth: field.width / 2 }
    : { ...PRESETS.Track, laneWidth: field.width };
};

for (const field of airfields as Airfield[]) {
  // Water lanes are the land as it is.
  if (field.surface === "water") continue;
  if (field.surface === "snow") {
    // A road would not read as snow: the snow field itself is levelled to a straight grade.
    const reach = field.length / 2 + 80, step = 10;
    const places = Array.from({ length: (2 * reach) / step + 1 }, (_, i) => i * step - reach);
    const heights = places.map((a) => natural.heightAt(along(TERRA.radius, field, a)));
    const middle = heights.reduce((sum, h) => sum + h, 0) / heights.length;
    const grade = places.reduce((sum, a, i) => sum + a * (heights[i] - middle), 0) / places.reduce((sum, a) => sum + a * a, 0);
    const stroke = new Stroke(TERRA, paint, (dir) => natural.heightAt(dir));
    for (const a of places) stroke.stamp({ kind: "flatten", height: middle + Math.max(-GRADE, Math.min(GRADE, grade)) * a }, along(TERRA.radius, field, a), 1.5 * field.width, 1, 0.5);
    stroke.end();
    continue;
  }
  const ends = [-1, 1].map((end) => along(TERRA.radius, field, (end * field.length) / 2));
  const [from, to] = ends.map((position) => ({ id: id++, position, z: NaN, natural: NaN }));
  for (const node of [from, to]) network.nodes.set(node.id, node);
  nodes.push(from, to);
  const record = network.build({
    id: id++,
    kind: "road",
    from: from.id,
    to: to.id,
    controls: [-1 / 6, 1 / 6].map((share) => along(TERRA.radius, field, share * field.length)),
    width: field.width,
    footprintWidth: field.width + 4,
    profile: profileOf(field),
  });
  // A straight profile fitted to the land, instead of the one that follows it.
  const { u, ground, z } = record;
  const mean = (values: ArrayLike<number>): number => Array.from(values).reduce((a, b) => a + b, 0) / values.length;
  const mu = mean(u), mg = mean(ground);
  let top = 0, bottom = 0;
  for (let i = 0; i < u.length; i++) {
    top += (u[i] - mu) * (ground[i] - mg);
    bottom += (u[i] - mu) ** 2;
  }
  const grade = Math.max(-GRADE, Math.min(GRADE, top / bottom));
  for (let i = 0; i < z.length; i++) z[i] = mg + grade * (u[i] - mu);
  network.put(record);
  network.bank(record.curve.id);
  curves.push(network.curves.get(record.curve.id)!);

  const stroke = new Stroke(TERRA, paint, (dir) => natural.heightAt(dir));
  for (let a = -field.length / 2 - APPROACH; a <= field.length / 2 + APPROACH; a += 30) {
    // Ferns and tall herbs count as grass: thinned, so that the edges show.
    for (const [form, value] of [["tree", 0], ["shrub", 0], ["grass", 0.15]] as const) {
      stroke.stamp({ kind: "density", form, value }, along(TERRA.radius, field, a), 100, 1, 0.3);
    }
  }
  stroke.end();
}
vectors.restore({ next: id, removed: [], nodes, curves, areas: [] });

// The finished grade, on the ground as the world now shapes it.
const shaped = new CpuHeightField(TERRA, vectors, paint);
for (const field of airfields as Airfield[]) {
  if (field.surface === "water") continue;
  const heights: number[] = [];
  for (let a = -field.length / 2 + 10; a <= field.length / 2 - 10; a += 10) heights.push(shaped.heightAt(along(TERRA.radius, field, a)));
  const grades = heights.slice(5).map((h, i) => Math.abs(h - heights[i]) / 50);
  const overall = (heights.at(-1)! - heights[0]) / (10 * (heights.length - 1));
  console.log(
    `${field.name.padEnd(24)} ${field.surface.padEnd(8)} ${heights[0].toFixed(0).padStart(5)} m ` +
    `grade ${(100 * overall).toFixed(2).padStart(5)} %, steepest 50 m ${(100 * Math.max(...grades)).toFixed(2)} %`,
  );
}

// Mid morning at the start of the game.
const DAY = TERRA.day;
const frames = new Frames(SYSTEM.bodies[0]!, SYSTEM.star);
let time = 0;
for (let i = 0; i < 4; i++) {
  const sun = frames.convertPosition([0, 0, 0], "system", "surface", time);
  const hours = 12 + ((Math.atan2(HOME[1], HOME[0]) - Math.atan2(sun[1], sun[0])) * 12) / Math.PI;
  time += ((((10 - hours) % 24) + 36) % 24 - 12) * (DAY / 24);
}
const home = airfields[0] as Airfield;
const up = along(TERRA.radius, home, -home.length / 2);
const ahead = along(TERRA.radius, home, 0);
const unit = (v: readonly number[]): Vec3 => v.map((c) => c / Math.hypot(...v)) as unknown as Vec3;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const forward = unit(ahead.map((c, i) => c - up[i]));
const right = unit(cross(forward, up));
const radius = TERRA.radius + shaped.heightAt(up) + 8;

const file = await encode({
  name: WORLD_NAME,
  camera: {
    frame: "surface",
    position: [up[0] * radius, up[1] * radius, up[2] * radius],
    orientation: quatFromBasis(right, cross(right, forward), [-forward[0], -forward[1], -forward[2]]),
    walking: false,
    time,
    weatherTime: 0,
  },
  planets: [{
    seed: TERRA.seed,
    sections: new Map([
      ["features", await featureSection(vectors).save()],
      ["paint", await paintSection(TERRA.radius, paint).save()],
      // Light wind and fair weather.
      ["weather", { json: { seed: 0, humidity: -0.2, temperature: 0, stability: 0.3, wind: 0.35, speed: 1, paused: false, offset: 0, windShift: 0 } }],
    ]),
  }],
});
await Bun.write(new URL("airfields.planet", import.meta.url).pathname, file);
console.log(`airfields.planet: ${(file.size / 1024).toFixed(0)} KB`);
process.exit(0);
