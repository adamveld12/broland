/**
 * Makes world.planet, the game's world, with the engine's own editor code:
 * desert around the start, highways past the lake and over the cove, tracks
 * into the desert, a snowfield with cleared trails through its forest and a
 * muddy rainforest run.
 * Waypoints are metres east and north of an anchor.
 *
 *   bun examples/backcountry/world.ts
 */
import { HOME, TERRA } from "../../src/bodies/home.ts";
import type { Vec3 } from "../../src/contracts.ts";
import { Frames } from "../../src/nav/frames.ts";
import { quatFromBasis } from "../../src/nav/math.ts";
import { paintSection } from "../../src/paint/section.ts";
import { PaintStore } from "../../src/paint/store.ts";
import { Stroke, type Brush } from "../../src/paint/stroke.ts";
import { faceOf, project } from "../../src/cube.ts";
import { CpuHeightField } from "../../src/planet/terrain.ts";
import { closest, joinRoads, samples } from "../../src/roads/join.ts";
import { PRESETS, type RoadProfile } from "../../src/roads/profile.ts";
import { Vectors } from "../../src/vector/index.ts";
import { BASINS, generateBasin, type Basin } from "../../src/vector/procedural.ts";
import { featureSection } from "../../src/vector/section.ts";
import { encode } from "../../src/world/file.ts";
import { LOCATIONS as locations, WORLD_NAME } from "./locations.ts";

// The vector features start a worker for rivers, which the build names in a
// global and a page starts from its own origin. Basins are made here instead.
Object.assign(globalThis, {
  VECTOR_WORKER_URL: new URL("../../src/vector/worker.ts", import.meta.url).href,
  location: { origin: "null" },
});

type Point = readonly [east: number, north: number];
type Anchor = { readonly lat: number; readonly lon: number };

const radians = Math.PI / 180;
const unit = ([x, y, z]: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

/** East, north and up at a place. */
function axes({ lat, lon }: Anchor): { east: Vec3; north: Vec3; up: Vec3 } {
  const la = lat * radians, lo = lon * radians;
  return {
    up: [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)],
    east: [-Math.sin(lo), Math.cos(lo), 0],
    north: [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)],
  };
}

function place(anchor: Anchor, [e, n]: Point): Vec3 {
  const { east, north, up } = axes(anchor);
  return unit(up.map((u, i) => u + (east[i] * e + north[i] * n) / TERRA.radius) as unknown as Vec3);
}

const LAKE: Anchor = { lat: -34.8656, lon: -166.0236 };
const DUNES: Anchor = { lat: -22.3079, lon: 153.8314 };
const MESAS: Anchor = { lat: -29.528, lon: 125.2137 };
const WASH: Anchor = { lat: -14.0391, lon: -163.0789 };
const WINTER: Anchor = { lat: -54.5, lon: -160 };
const JUNGLE: Anchor = { lat: -20.2005, lon: 175.5318 };

const paint = new PaintStore();
const vectors = new Vectors(TERRA, paint);
const natural = new CpuHeightField(TERRA);

// Roads are solved against the rivers and lakes around them.
const loader = vectors as unknown as { insert(basin: Basin): void };
for (const anchor of [LAKE, DUNES, MESAS, WASH, WINTER]) {
  const dir = place(anchor, [0, 0]);
  const face = faceOf(...dir), { u, v } = project(face, dir);
  const x = Math.floor(((u + 1) / 2) * BASINS), y = Math.floor(((v + 1) / 2) * BASINS);
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) loader.insert(generateBasin(TERRA, face, x + i, y + j));
}

const stroke = new Stroke(TERRA, paint, (dir) => natural.heightAt(dir));
const stamp = (brush: Brush, anchor: Anchor, at: Point, radius: number, strength = 1, softness = 0.35): void => {
  stroke.stamp(brush, place(anchor, at), radius, strength, softness);
};
/** Stamps along straight stretches between points, closely enough to leave no gaps. */
const sweep = (brush: Brush, anchor: Anchor, points: readonly Point[], radius: number): void => {
  points.slice(1).forEach((b, k) => {
    const a = points[k];
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / radius);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      stamp(brush, anchor, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], radius);
    }
  });
};

// Desert from the sea to the hills around the start lake.
stamp({ kind: "biome", biome: "desert" }, LAKE, [500, 500], 5000);
// The lake, its outflow and the head of the cove keep their natural, green ground:
// desert landforms would cut the rim and drain the lake to the sea.
stamp({ kind: "biome", biome: null }, LAKE, [-280, -50], 1050, 1, 0.3);
stamp({ kind: "biome", biome: null }, LAKE, [-300, -900], 850, 1, 0.3);

// The motorways climb out of the lake basin through cuttings, not up the hillside.
const MOTORWAY_EAST: readonly Point[] = [[650, 750], [1200, 1050], [2000, 1150], [3300, 900]];
const MOTORWAY_NORTH: readonly Point[] = [[650, 750], [700, 1500], [300, 2300], [-300, 3200]];
/** Grade of a cutting's floor. */
const CUTTING = 0.07;
const foot = natural.heightAt(place(LAKE, MOTORWAY_EAST[0]));
for (const route of [MOTORWAY_EAST, MOTORWAY_NORTH]) {
  let run = 0;
  route.slice(1).forEach((b, k) => {
    const a = route[k];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0; s < length; s += 60) {
      const at: Point = [a[0] + ((b[0] - a[0]) * s) / length, a[1] + ((b[1] - a[1]) * s) / length];
      const floor = foot + CUTTING * (run + s);
      if (natural.heightAt(place(LAKE, at)) > floor) stamp({ kind: "flatten", height: floor }, LAKE, at, 220, 1, 0.7);
    }
    run += length;
  });
}

// A snowfield: open tundra to the north-west, forest around the trails, rough
// hills to the west and the gentle drumlins of the shore to the east.
stamp({ kind: "temperature" }, WINTER, [-900, 0], 4500, -18, 0.3);
stamp({ kind: "biome", biome: "borealForest" }, WINTER, [-900, -200], 3000);
stamp({ kind: "biome", biome: "tundra" }, WINTER, [-2000, 1500], 1800, 1, 0.5);
for (const [at, size, peak] of [[[-2300, -200], 600, 110], [[-2000, -900], 450, 70], [[-2500, 600], 500, 80]] as const) {
  stamp({ kind: "mountain", seed: at[0] + at[1] }, WINTER, at, size, peak, 0.6);
}
const TRAILS: readonly (readonly Point[])[] = [
  [[-900, 0], [-900, 350], [-700, 700], [-850, 1100], [-1400, 1300], [-1800, 900], [-1700, 400], [-1200, 150], [-900, 0]],
  [[-900, 0], [-1100, -350], [-1600, -500], [-2100, -350], [-2400, 100], [-2200, 600], [-1700, 400]],
  [[-900, 0], [-650, -350], [-750, -800], [-1200, -1100], [-1700, -900], [-1600, -500]],
];
for (const trail of TRAILS) {
  for (const form of ["tree", "shrub"] as const) sweep({ kind: "density", form, value: 0 }, WINTER, trail, 9);
}
// Thinned beside the trails too.
for (const trail of TRAILS) sweep({ kind: "density", form: "grass", value: 0.1 }, WINTER, trail, 9);
// A muddy run through the rainforest.
const MUD_TRAIL: readonly Point[] = [[0, -700], [-150, -300], [0, 0], [250, 300], [100, 700], [-300, 850]];
for (const form of ["tree", "shrub"] as const) sweep({ kind: "density", form, value: 0 }, JUNGLE, MUD_TRAIL, 9);
sweep({ kind: "density", form: "grass", value: 0.1 }, JUNGLE, MUD_TRAIL, 9);
stroke.end();

// Lakes and rivers settle on the painted ground before roads are laid beside them.
const { releveller } = vectors as unknown as { releveller: { readonly idle: boolean; work(distance: (key: number) => number): void } };
do {
  await Bun.sleep(20);
  releveller.work(() => 0);
} while (!releveller.idle);

/** A node shared by the roads that meet at a named place. */
const junctions = new Map<string, number>();
const node = (key: string, position: Vec3): number => {
  let id = junctions.get(key);
  if (id === undefined) junctions.set(key, (id = vectors.addNode(position)));
  return id;
};

/** The roads as drawn, to name their pieces by once junctions have split them. */
const roads: { name: string; points: Vec3[] }[] = [];
/** A smooth road through the points, ending on nodes that other roads can share. */
function road(name: string, anchor: Anchor, profile: RoadProfile, points: readonly Point[]): void {
  const width = (profile.forward + profile.backward) * profile.laneWidth + 2 * profile.shoulder + profile.median;
  const at = points.map((p) => place(anchor, p));
  const handle = (i: number, toward: number): Vec3 => {
    const before = at[Math.max(0, i - 1)], after = at[Math.min(at.length - 1, i + 1)];
    return unit(at[i].map((v, c) => v + (toward * (after[c] - before[c])) / 6) as unknown as Vec3);
  };
  const controls = at.slice(1).flatMap((_, i) => [handle(i, 1), handle(i + 1, -1), ...(i + 2 < at.length ? [at[i + 1]] : [])]);
  const end = (i: number): number => node(`${anchor.lat},${points[i]}`, at[i]);
  vectors.addCurve({
    kind: "road", from: end(0), to: end(points.length - 1), controls, width, footprintWidth: width + 4, profile,
  });
  roads.push({ name, points: [at[0], ...controls, at[at.length - 1]] });
}

const highway: RoadProfile = { ...PRESETS["Two-lane with shoulders"], bridges: "auto" };
// Tracks ride the ground over dunes and washes.
const track: RoadProfile = { ...PRESETS.Track, laneWidth: 2.5, bridges: "never" };

// The coast highway comes up from the south-east, bridges the cove and runs
// along the east shore of the lake, then leaves to the north-west.
road("Coast highway south", LAKE, highway, [
  [2600, -2300], [1900, -1750], [1450, -1200], [1250, -950], [900, -880], [500, -780], [380, -500], [620, -220], [700, 100], [720, 400], [650, 750],
]);
road("Coast highway north", LAKE, highway, [
  [650, 750], [300, 900], [-200, 950], [-650, 1200], [-1150, 1400], [-1800, 1500], [-2700, 1800],
]);
road("Desert motorway east", LAKE, { ...PRESETS.Motorway, bridges: "auto" }, MOTORWAY_EAST);
road("Desert motorway north", LAKE, { ...PRESETS.Motorway, bridges: "auto" }, MOTORWAY_NORTH);
// Both tracks leave the highway near its ground, at wide angles, and well before the junction of the
// highways: a short stretch between two junctions cannot climb between their heights without a step.
road("Lookout track", LAKE, track, [[600, -252], [850, -300], [1100, -50], [1100, 350], [1600, 500], [2100, 300], [2500, -200], [2300, -800], [1800, -900]]);
road("Cove track", LAKE, track, [[455, -392], [280, -380], [100, -700], [-300, -880], [-700, -850], [-1100, -950], [-1150, -1250]]);

road("Dune track", DUNES, track, [[0, -900], [100, -450], [0, 0], [-150, 400], [0, 900], [300, 1200]]);
road("Mesa track", MESAS, track, [[-1600, -300], [-1100, -100], [-800, 300], [-850, 800], [-1200, 1200]]);
road("Wash track", WASH, track, [[-500, -900], [-450, -300], [-500, 200], [-200, 600], [-300, 1100]]);

// The tracks leave the highway partway along it. Roads that meet share a node there, and so one height.
joinRoads(TERRA.radius, vectors, vectors.edits().curves.map((c) => c.curve));

// The finished grade, on the ground as the world now shapes it.
const shaped = new CpuHeightField(TERRA, vectors, paint);
const grades = new Map(roads.map(({ name }) => [name, { length: 0, bridged: 0, steepest: 0 }]));
const drawn = roads.map((r) => samples(TERRA.radius, r.points));
for (const { curve, u, z, deck } of vectors.edits().curves) {
  if (curve.kind !== "road") continue;
  const line = samples(TERRA.radius, [vectors.node(curve.from)!.position, ...curve.controls, vectors.node(curve.to)!.position]);
  const middle = line[line.length >> 1].p;
  const away = drawn.map((r) => closest(TERRA.radius, r, middle).distance);
  const grade = grades.get(roads[away.indexOf(Math.min(...away))].name)!;
  grade.length += u[u.length - 1];
  for (let i = 1; i < u.length; i++) {
    if (deck?.[i - 1]) grade.bridged += u[i] - u[i - 1];
    if (u[i] > u[i - 1]) grade.steepest = Math.max(grade.steepest, Math.abs(z[i] - z[i - 1]) / (u[i] - u[i - 1]));
  }
}
for (const [name, { length, bridged, steepest }] of grades) {
  console.log(
    `${name.padEnd(24)} ${length.toFixed(0).padStart(5)} m, ${bridged.toFixed(0).padStart(4)} m bridged, ` +
    `steepest ${(100 * steepest).toFixed(1)} %`,
  );
}
for (const { name, lat, lon } of locations) {
  const dir = place({ lat, lon }, [0, 0]);
  const height = shaped.heightAt(dir);
  const rise = Math.hypot(shaped.heightAt(place({ lat, lon }, [4, 0])) - height, shaped.heightAt(place({ lat, lon }, [0, 4])) - height) / 4;
  console.log(
    `${name.padEnd(24)} ${height.toFixed(1).padStart(7)} m, slope ${(100 * rise).toFixed(1)} %, ` +
    `${vectors.waterAt(dir) > height || height < 0 ? "WET" : "dry"}`,
  );
}

// Late afternoon at the start of the game.
const home = locations[0];
const DAY = TERRA.day;
const spot = place(home, [0, 0]);
const frames = new Frames(HOME, HOME.bodies[0]!);
let time = 0;
for (let i = 0; i < 4; i++) {
  const sun = frames.convertPosition([0, 0, 0], "system", "surface", time);
  const hours = 12 + ((Math.atan2(spot[1], spot[0]) - Math.atan2(sun[1], sun[0])) * 12) / Math.PI;
  time += ((((15.5 - hours) % 24) + 36) % 24 - 12) * (DAY / 24);
}
const { east, north, up } = axes(home);
const heading = home.heading * radians;
const forward = east.map((e, i) => e * Math.sin(heading) + north[i] * Math.cos(heading)) as unknown as Vec3;
const right = east.map((e, i) => e * Math.cos(heading) - north[i] * Math.sin(heading)) as unknown as Vec3;
const radius = TERRA.radius + shaped.heightAt(spot) + 3;

const file = await encode({
  name: WORLD_NAME,
  camera: {
    frame: "surface",
    position: [spot[0] * radius, spot[1] * radius, spot[2] * radius],
    orientation: quatFromBasis(right, up, [-forward[0], -forward[1], -forward[2]]),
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
await Bun.write(new URL("world.planet", import.meta.url).pathname, file);
console.log(`world.planet: ${(file.size / 1024).toFixed(0)} KB`);
process.exit(0);
