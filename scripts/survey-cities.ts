// Usage: bun scripts/survey-cities.ts [folder]
//        bun scripts/survey-cities.ts ground
//
// Finds every city of Terra and writes src/cities/census.bin, which those
// seen from orbit are drawn from (see src/cities/census.ts). It takes about
// 50 ms of one core for each of 393,216 basins, over five hours in all, and shares
// them among the cores. It goes on where it stopped as long as its folder, by
// default node_modules/.survey, is there: delete that after a change to what
// `settle` goes by, or it keeps the cities of before. With "ground" it keeps the
// cities of the file and looks only at the ground around them again, which takes
// minutes: enough after a change to how far suburbs go.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { HOME } from "../src/bodies/home.ts";
import { placedOf } from "../src/bodies/system.ts";
import { decode, encode, sideOf, type Counted, type Lit } from "../src/cities/census.ts";
import { CELLS } from "../src/cities/sites.ts";
import { outerOf } from "../src/cities/suburbs.ts";
import type { Vec3 } from "../src/contracts.ts";
import { CpuHeightField } from "../src/planet/terrain.ts";
import { citiesOfBasin } from "../src/vector/procedural.ts";

/** Metres over which a slope is taken, and the steepest that is built on. */
const OVER = 80;
const STEEPEST = 0.24;

/** Which cells of the square around a city are dry and not steep, as `Lit.land`. */
function landOf(city: Lit, ground: CpuHeightField): number[] | null {
  const { dir: c, x, radius } = city, side = sideOf(radius), outer = outerOf(city);
  const y = [c[1] * x[2] - c[2] * x[1], c[2] * x[0] - c[0] * x[2], c[0] * x[1] - c[1] * x[0]];
  const heightAt = (a: number, b: number): number => {
    const p = [0, 1, 2].map((k) => c[k] + (a * x[k] + b * y[k]) / body.radius), l = Math.hypot(...p);
    return ground.heightAt([p[0] / l, p[1] / l, p[2] / l]);
  };
  const land: number[] = new Array((side * side) / 32).fill(0);
  let all = true;
  for (let n = 0; n < side * side; n++) {
    const a = ((2 * (n % side) + 1) / side - 1) * outer, b = ((2 * Math.floor(n / side) + 1) / side - 1) * outer;
    const h = heightAt(a, b);
    if (h >= 2 && Math.hypot(heightAt(a + OVER, b) - h, heightAt(a, b + OVER) - h) < STEEPEST * OVER) land[n >> 5] |= 1 << (n & 31);
    // What lies past its last block does not count.
    else if (Math.hypot(a, b) < outer) all = false;
  }
  return all ? null : land.map((bits) => bits >>> 0);
}

/** The cities of a census. */
function read(bytes: Uint8Array): Lit[] {
  const reading = decode(bytes.slice().buffer, body.seed, body.radius);
  for (;;) { const { done, value } = reading.next(); if (done) return value; }
}

/** Writes the census of these cities, with the ground around them looked at afresh. */
function write(cities: readonly Counted[]): void {
  const ground = new CpuHeightField(body);
  // As they will be read again, a little off from where they were found.
  const bytes = encode(body.seed, read(encode(body.seed, cities)).map((city) => ({ ...city, land: landOf(city, ground) })));
  writeFileSync(FILE, bytes);
  console.log(`${cities.length} cities in ${bytes.length} bytes`);
}

const FILE = "src/cities/census.bin";
const BASINS = 6 * CELLS * CELLS;
/** Basins between saves. */
const BATCH = 256;
const [folder = "node_modules/.survey", batches] = process.argv.slice(2);
const { body } = placedOf(HOME, "Terra");

if (folder === "ground") {
  write(read(readFileSync(FILE)));
} else if (batches === undefined) {
  mkdirSync(folder, { recursive: true });
  const cores = availableParallelism();
  const codes = await Promise.all(Array.from({ length: cores }, (_, core) =>
    Bun.spawn(["bun", import.meta.path, folder, `${core}/${cores}`], { stdio: ["ignore", "inherit", "inherit"] }).exited));
  if (codes.some((code) => code !== 0)) throw new Error("A part of the survey failed. Run it again to go on.");
  const ground = new CpuHeightField(body);
  const cities = readdirSync(folder).filter((name) => /^\d+\.txt$/.test(name)).flatMap((name) =>
    readFileSync(`${folder}/${name}`, "utf8").split("\n").filter(Boolean).map((line) => {
      const [basin, a, b, c, d, e, f, radius] = line.split(" ").map(Number);
      const dir: Vec3 = [a, b, c];
      return { basin, dir, height: ground.heightAt(dir), x: [d, e, f] as Vec3, radius, land: null };
    }));
  write(cities);
} else {
  const [core, cores] = batches.split("/").map(Number);
  for (let batch = core; batch * BATCH < BASINS; batch += cores) {
    // Written whole or not at all, so that a stop leaves no half of a batch.
    const file = `${folder}/${batch}.txt`;
    if (existsSync(file)) continue;
    let text = "";
    for (let basin = batch * BATCH; basin < (batch + 1) * BATCH; basin++) {
      const rest = basin % (CELLS * CELLS);
      for (const city of citiesOfBasin(body, Math.floor(basin / (CELLS * CELLS)), rest % CELLS, Math.floor(rest / CELLS))) {
        text += `${[city.basin, ...city.centre, ...city.x, city.radius].join(" ")}\n`;
      }
    }
    writeFileSync(file, text);
    if (core === 0) console.log(`${((100 * batch * BATCH) / BASINS).toFixed(1)}%`);
  }
}
