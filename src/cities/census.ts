/**
 * Every city of the planet in a few bytes each, for the view from afar: sites.ts knows
 * only those around the camera, and finding the rest takes hours of routing
 * rivers. scripts/survey-cities.ts makes the file; it holds for one planet and
 * must be made again when anything that `settle` goes by changes.
 *
 * The file is a header of little-endian u32 (MAGIC, the body's seed, count),
 * then for each city
 * - a byte: how many basins it lies after the last, 255 for as many with no city
 * - a byte: the height of its ground
 * - a u32: 11 bits each of its place across the basin, 9 of its radius, and one
 *   if there is ground in and around it that nobody builds on
 * - a byte: the angle of its streets
 * - then, 8 bytes, or 32 from a radius of LARGE: a bit for each cell of a square
 *   around it and its suburbs, 1 for ground that is dry and not steep.
 * Basins go face by face in Morton order, so that neighbours lie together.
 */
import { FACE_U, type Vec3 } from "../contracts.ts";
import { cubeDirection } from "../cube.ts";
import { LARGEST, SMALLEST } from "./settle.ts";
import { basinAt, CELLS, lookOf, placeOf, PLACES, SITE_LEVEL } from "./sites.ts";
import { suburbsOf } from "./suburbs.ts";

const MAGIC = 0x43495432;
const HEADER = 12;
/** Metres of radius in a step of its bits. */
const STEP = (LARGEST - SMALLEST) / 511;
/** The square of the bits reaches as far as the city, see `outerOf`, and has as many cells a side: more for the larger cities. */
export const LARGE = 700;
export const sideOf = (radius: number): number => (radius < LARGE ? 8 : 16);
/** Metres of ground that the greatest byte stands for; steps are finer lower down. */
const HIGHEST = 9000;

/** What is known of a city from afar. */
export interface Lit {
  readonly dir: Vec3;
  /** Of its ground above the sea, metres. */
  readonly height: number;
  readonly radius: number;
  /** Unit vector along its streets, as `City.x`. */
  readonly x: Vec3;
  readonly seed: number;
  /** `basinKey` of the basin it lies in. */
  readonly basin: number;
  /** Of its suburbs, as `City.reach`. */
  readonly reach: readonly number[];
  /** Bits of the cells that can be built on, along x first, 32 to a number; null if all can. */
  readonly land: readonly number[] | null;
}

/** What goes into the census. */
export type Counted = Omit<Lit, "seed" | "reach">;

const spread = (x: number): number => {
  let out = 0;
  for (let b = 0; b < SITE_LEVEL; b++) out += ((x >> b) & 1) << (2 * b);
  return out;
};
const gather = (m: number): number => {
  let out = 0;
  for (let b = 0; b < SITE_LEVEL; b++) out += ((m >> (2 * b)) & 1) << b;
  return out;
};

/** Unit vectors square to a direction: along u of its face, and on the left of that. */
function tangents(face: number, dir: Vec3): [Vec3, Vec3] {
  const u = FACE_U[face], d = u[0] * dir[0] + u[1] * dir[1] + u[2] * dir[2];
  const p = [u[0] - d * dir[0], u[1] - d * dir[1], u[2] - d * dir[2]], l = Math.hypot(p[0], p[1], p[2]);
  const x: Vec3 = [p[0] / l, p[1] / l, p[2] / l];
  return [x, [dir[1] * x[2] - dir[2] * x[1], dir[2] * x[0] - dir[0] * x[2], dir[0] * x[1] - dir[1] * x[0]]];
}

export function encode(seed: number, cities: readonly Counted[]): Uint8Array {
  const order = cities.map((city) => {
    const { basin, dir: c, land } = city;
    const face = Math.floor(basin / (CELLS * CELLS)), rest = basin % (CELLS * CELLS), i = rest % CELLS, j = Math.floor(rest / CELLS);
    const [a, b] = placeOf(c), [x, y] = tangents(face, c);
    const turn = Math.atan2(city.x[0] * y[0] + city.x[1] * y[1] + city.x[2] * y[2], city.x[0] * x[0] + city.x[1] * x[1] + city.x[2] * x[2]);
    const word = a + b * 2 ** 11 + Math.max(0, Math.min(511, Math.round((city.radius - SMALLEST) / STEP))) * 2 ** 22 + (land ? 2 ** 31 : 0);
    return {
      at: face * CELLS * CELLS + spread(i) + 2 * spread(j), word, land,
      high: Math.round(255 * Math.sqrt(Math.max(0, Math.min(1, city.height / HIGHEST)))),
      angle: Math.round((turn / (2 * Math.PI)) * 256) & 255,
    };
  }).sort((a, b) => a.at - b.at || a.word - b.word);
  const out: number[] = [];
  const put = (word: number): void => void out.push(word & 255, (word >>> 8) & 255, (word >>> 16) & 255, (word >>> 24) & 255);
  let last = 0;
  for (const { at, word, land, high, angle } of order) {
    let gap = at - last;
    for (; gap >= 255; gap -= 255) out.push(255);
    out.push(gap, high);
    put(word);
    out.push(angle);
    if (land) land.forEach(put);
    last = at;
  }
  const bytes = new Uint8Array(HEADER + out.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, seed >>> 0, true);
  view.setUint32(8, cities.length, true);
  bytes.set(out, HEADER);
  return bytes;
}

/** Cities read between two breaks. */
const BREAK = 8192;

/** The cities of a census of the body with this seed and radius; throws for another's or for anything else. It yields every few milliseconds. */
export function* decode(buffer: ArrayBuffer, seed: number, R: number): Generator<void, Lit[]> {
  const view = new DataView(buffer);
  if (buffer.byteLength < HEADER || view.getUint32(0, true) !== MAGIC) throw new Error("not a census");
  if (view.getUint32(4, true) !== seed >>> 0) throw new Error("of another planet");
  const count = view.getUint32(8, true);
  const cities: Omit<Lit, "reach">[] = new Array(count);
  let at = 0, p = HEADER;
  for (let n = 0; n < count; n++) {
    if (n % BREAK === 0) yield;
    let gap: number;
    while ((gap = view.getUint8(p++)) === 255) at += 255;
    at += gap;
    const high = view.getUint8(p++) / 255, word = view.getUint32(p, true), angle = (view.getUint8(p + 4) / 256) * 2 * Math.PI;
    p += 5;
    const radius = SMALLEST + STEP * ((word >>> 22) & 511);
    let land: number[] | null = null;
    if (word >>> 31) {
      land = [];
      for (let bits = sideOf(radius) ** 2; bits > 0; bits -= 32, p += 4) land.push(view.getUint32(p, true));
    }
    const face = Math.floor(at / (CELLS * CELLS)), m = at % (CELLS * CELLS);
    const place = (cell: number, bits: number): number => ((cell + (bits + 0.5) / PLACES) / CELLS) * 2 - 1;
    const dir = cubeDirection(face, place(gather(m), word & 2047), place(gather(m >> 1), (word >>> 11) & 2047), [0, 0, 0] as [number, number, number]);
    const [x, y] = tangents(face, dir), c = Math.cos(angle), s = Math.sin(angle), basin = basinAt(dir);
    cities[n] = {
      dir, height: HIGHEST * high * high, radius,
      x: [c * x[0] + s * y[0], c * x[1] + s * y[1], c * x[2] + s * y[2]], seed: lookOf(seed, basin, dir), basin, land,
    };
  }
  const known: Lit[] = new Array(count);
  // Those of a basin lie together.
  for (let first = 0, next = 0, last = 0; first < count; first = next) {
    if (first - last > BREAK) { last = first; yield; }
    while (next < count && cities[next].basin === cities[first].basin) next++;
    const some = cities.slice(first, next);
    const reaches = suburbsOf(some.map(({ dir: d, x, radius }) => ({
      centre: d, x, y: [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]], radius,
    })), R);
    some.forEach((city, k) => { known[first + k] = { ...city, reach: reaches[k] }; });
  }
  return known;
}
